import { AwsClient } from "aws4fetch";

import { readLiveConfig, type LiveConfig } from "@/lib/live/config";

/* ============================================================
 * The lives-only R2 bucket (server only).
 *
 * Recordings go from the host's browser straight to R2 as the
 * parts of one multipart upload, through short-lived links this
 * server signs; the keys never leave the server. Playback uses
 * a signed GET link made after the audience check.
 *
 * Errors carry the step and the HTTP status only — never keys,
 * links or signatures.
 * ============================================================ */

export interface UploadedPart {
  partNumber: number;
  etag: string;
}

export class R2Error extends Error {
  status: number;

  constructor(step: string, status: number) {
    super(`R2 ${step} failed (${status})`);
    this.name = "R2Error";
    this.status = status;
  }
}

function setup(step: string): { config: LiveConfig; client: AwsClient } {
  const config = readLiveConfig();
  if (!config) throw new R2Error(`${step}: not configured`, 503);

  const client = new AwsClient({
    accessKeyId: config.r2AccessKeyId,
    secretAccessKey: config.r2SecretAccessKey,
    service: "s3",
    region: "auto",
  });

  return { config, client };
}

function objectUrl(config: LiveConfig, key: string): URL {
  const path = key.split("/").map(encodeURIComponent).join("/");
  return new URL(`https://${config.r2AccountId}.r2.cloudflarestorage.com/${encodeURIComponent(config.r2Bucket)}/${path}`);
}

async function send(step: string, client: AwsClient, url: URL, init: RequestInit, okStatuses: number[] = []) {
  const request = await client.sign(url.toString(), init);
  const response = await fetch(request);
  const text = await response.text();

  if (okStatuses.includes(response.status)) return text;
  // S3 can answer 200 with an error inside (CompleteMultipartUpload).
  if (!response.ok || /<Error>/.test(text)) {
    throw new R2Error(step, response.ok ? 500 : response.status);
  }

  return text;
}

const xmlValue = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1] ?? null;

const decodeXml = (text: string) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

const encodeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function signLink(step: string, key: string, method: string, params: Record<string, string>, expiresSeconds: number) {
  const { config, client } = setup(step);
  const url = objectUrl(config, key);

  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  url.searchParams.set("X-Amz-Expires", String(expiresSeconds));

  const signed = await client.sign(url.toString(), { method, aws: { signQuery: true } });
  return signed.url;
}

/** Starts the recording's upload; returns R2's upload id. */
export async function createMultipartUpload(key: string, mime: string): Promise<string> {
  const { config, client } = setup("start upload");
  const url = objectUrl(config, key);
  url.searchParams.set("uploads", "");

  const xml = await send("start upload", client, url, { method: "POST", headers: { "Content-Type": mime } });
  const uploadId = xmlValue(xml, "UploadId");
  if (!uploadId) throw new R2Error("start upload", 502);

  return decodeXml(uploadId);
}

/** A link the host's browser PUTs one part to. */
export function signUploadPart(key: string, uploadId: string, partNumber: number, expiresSeconds = 900): Promise<string> {
  return signLink("sign part", key, "PUT", { partNumber: String(partNumber), uploadId }, expiresSeconds);
}

export async function completeMultipartUpload(key: string, uploadId: string, parts: UploadedPart[]): Promise<void> {
  const { config, client } = setup("complete upload");
  const url = objectUrl(config, key);
  url.searchParams.set("uploadId", uploadId);

  const body =
    "<CompleteMultipartUpload>" +
    [...parts]
      .sort((a, b) => a.partNumber - b.partNumber)
      .map((part) => `<Part><PartNumber>${part.partNumber}</PartNumber><ETag>${encodeXml(part.etag)}</ETag></Part>`)
      .join("") +
    "</CompleteMultipartUpload>";

  await send("complete upload", client, url, {
    method: "POST",
    headers: { "Content-Type": "application/xml" },
    body,
  });
}

/** The parts R2 already holds (used when the host is gone). */
export async function listUploadedParts(key: string, uploadId: string): Promise<(UploadedPart & { size: number })[]> {
  const { config, client } = setup("list parts");
  const url = objectUrl(config, key);
  url.searchParams.set("uploadId", uploadId);

  const xml = await send("list parts", client, url, { method: "GET" });
  const parts: (UploadedPart & { size: number })[] = [];

  for (const match of xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
    const partNumber = Number(xmlValue(match[1], "PartNumber"));
    const etag = xmlValue(match[1], "ETag");
    const size = Number(xmlValue(match[1], "Size"));
    if (Number.isInteger(partNumber) && partNumber > 0 && etag) {
      parts.push({ partNumber, etag: decodeXml(etag), size: Number.isFinite(size) ? size : 0 });
    }
  }

  return parts.sort((a, b) => a.partNumber - b.partNumber);
}

export async function abortMultipartUpload(key: string, uploadId: string): Promise<void> {
  const { config, client } = setup("abort upload");
  const url = objectUrl(config, key);
  url.searchParams.set("uploadId", uploadId);

  await send("abort upload", client, url, { method: "DELETE" }, [404]);
}

/** A playback link, made only after the audience check. */
export function signGetUrl(key: string, expiresSeconds = 3600): Promise<string> {
  return signLink("sign playback", key, "GET", {}, expiresSeconds);
}

export async function deleteObject(key: string): Promise<void> {
  const { config, client } = setup("delete");
  await send("delete", client, objectUrl(config, key), { method: "DELETE" }, [404]);
}
