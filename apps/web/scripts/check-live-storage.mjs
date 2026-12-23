// Checks the lives-only R2 bucket once the owner has set it up:
// a recording uploads in parts through signed links, exactly as
// the host's browser does it, and can be read back and deleted.
//
//   pnpm --filter web live:check                       (storage only)
//   pnpm --filter web live:check https://your-app.example  (also CORS for that address)
//
// Reads R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and
// R2_LIVE_BUCKET from .env.local. Prints OK or the step that
// failed; never prints the settings themselves.

import { AwsClient } from "aws4fetch";

const MiB = 1024 * 1024;

function fail(step, status) {
  console.error(`FAILED at ${step}: ${status}`);
  process.exit(1);
}

const settings = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_LIVE_BUCKET"];
const missing = settings.filter((name) => !process.env[name]?.trim());
if (missing.length) fail("settings", `missing ${missing.join(", ")}`);

const env = (name) => process.env[name].trim();
const client = new AwsClient({
  accessKeyId: env("R2_ACCESS_KEY_ID"),
  secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
  service: "s3",
  region: "auto",
});

const key = `lives/_check/${Date.now()}.bin`;
const objectUrl = () =>
  new URL(`https://${env("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com/${encodeURIComponent(env("R2_LIVE_BUCKET"))}/${key}`);

async function call(step, url, init, okStatuses = [200]) {
  let response;
  try {
    response = await fetch(await client.sign(url.toString(), init));
  } catch (error) {
    fail(step, error instanceof Error ? error.name : "network error");
  }
  const text = await response.text();
  if (!okStatuses.includes(response.status) || /<Error>/.test(text)) fail(step, response.status);
  return { response, text };
}

async function signPart(uploadId, partNumber) {
  const url = objectUrl();
  url.searchParams.set("partNumber", String(partNumber));
  url.searchParams.set("uploadId", uploadId);
  url.searchParams.set("X-Amz-Expires", "900");
  return (await client.sign(url.toString(), { method: "PUT", aws: { signQuery: true } })).url;
}

const origin = process.argv[2];

// 1. Start the upload.
const startUrl = objectUrl();
startUrl.searchParams.set("uploads", "");
const started = await call("start upload", startUrl, { method: "POST", headers: { "Content-Type": "application/octet-stream" } });
const uploadId = started.text.match(/<UploadId>([\s\S]*?)<\/UploadId>/)?.[1];
if (!uploadId) fail("start upload", "no upload id");

// 2. The browser's CORS question, when an address was given: may
//    the app PUT a part, with its Content-Type?
if (origin) {
  const preflight = await fetch(await signPart(uploadId, 1), {
    method: "OPTIONS",
    headers: { Origin: origin, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "content-type" },
  }).catch(() => null);
  const allowed = preflight?.headers.get("access-control-allow-origin");
  if (!preflight?.ok || (allowed !== "*" && allowed !== origin)) fail("CORS for PUT", preflight?.status ?? "network error");
}

// 3. Upload two parts through signed links, as the browser does. The
//    upload's own answer must let the app read the ETag.
const parts = [];
for (const [partNumber, size] of [
  [1, 5 * MiB],
  [2, 1024],
]) {
  const step = `upload part ${partNumber}`;
  const response = await fetch(await signPart(uploadId, partNumber), {
    method: "PUT",
    headers: { "Content-Type": "video/mp4", ...(origin ? { Origin: origin } : {}) },
    body: new Uint8Array(size).fill(partNumber),
  }).catch(() => fail(step, "network error"));
  if (!response.ok) fail(step, response.status);
  const etag = response.headers.get("etag");
  if (!etag) fail(step, "no ETag");

  if (origin) {
    const exposed = (response.headers.get("access-control-expose-headers") ?? "").toLowerCase();
    if (!exposed.split(",").map((name) => name.trim()).includes("etag")) fail("CORS expose ETag", "ETag not exposed");
  }

  parts.push({ partNumber, etag });
}

// 4. Complete it.
const completeUrl = objectUrl();
completeUrl.searchParams.set("uploadId", uploadId);
await call("complete upload", completeUrl, {
  method: "POST",
  headers: { "Content-Type": "application/xml" },
  body:
    "<CompleteMultipartUpload>" +
    parts.map((part) => `<Part><PartNumber>${part.partNumber}</PartNumber><ETag>${part.etag}</ETag></Part>`).join("") +
    "</CompleteMultipartUpload>",
});

// 5. Read its size back.
const head = await call("read back", objectUrl(), { method: "HEAD" });
const size = Number(head.response.headers.get("content-length"));
if (size !== 5 * MiB + 1024) fail("read back", `size ${size}`);

// 6. Clean up.
await call("delete", objectUrl(), { method: "DELETE" }, [200, 204]);

process.stdout.write("OK\n");
