// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  R2Error,
  abortMultipartUpload,
  completeMultipartUpload,
  createMultipartUpload,
  deleteObject,
  listUploadedParts,
  signGetUrl,
  signUploadPart,
} from "@/lib/live/r2";

const KEY = "lives/u1/l1.mp4";
const BUCKET_URL = "https://acct.r2.cloudflarestorage.com/lives-bucket";
const fetchMock = vi.fn<(input: Request) => Promise<Response>>();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T10:00:00Z"));
  vi.stubEnv("CLOUDFLARE_REALTIME_APP_ID", "app-1");
  vi.stubEnv("CLOUDFLARE_REALTIME_APP_TOKEN", "sfu-secret");
  vi.stubEnv("R2_ACCOUNT_ID", "acct");
  vi.stubEnv("R2_ACCESS_KEY_ID", "key-id");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "r2-secret-value");
  vi.stubEnv("R2_LIVE_BUCKET", "lives-bucket");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const lastRequest = () => fetchMock.mock.calls.at(-1)![0];

describe("R2 storage for live recordings", () => {
  it("starts an upload and reads its id", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        `<?xml version="1.0" encoding="UTF-8"?><InitiateMultipartUploadResult><Bucket>lives-bucket</Bucket><Key>${KEY}</Key><UploadId>up-1</UploadId></InitiateMultipartUploadResult>`,
      ),
    );

    await expect(createMultipartUpload(KEY, "video/mp4")).resolves.toBe("up-1");

    const request = lastRequest();
    expect(request.method).toBe("POST");
    expect(request.url).toBe(`${BUCKET_URL}/${KEY}?uploads=`);
    expect(request.headers.get("authorization")).toMatch(/^AWS4-HMAC-SHA256 /);
    expect(request.headers.get("content-type")).toBe("video/mp4");
  });

  it("signs one part for 15 minutes", async () => {
    const url = await signUploadPart(KEY, "up-1", 3);
    const parsed = new URL(url);

    expect(`${parsed.origin}${parsed.pathname}`).toBe(`${BUCKET_URL}/${KEY}`);
    expect(parsed.searchParams.get("partNumber")).toBe("3");
    expect(parsed.searchParams.get("uploadId")).toBe("up-1");
    expect(parsed.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(parsed.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(url).not.toContain("r2-secret-value");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("completes with the parts in order", async () => {
    fetchMock.mockResolvedValue(new Response("<CompleteMultipartUploadResult></CompleteMultipartUploadResult>"));

    await completeMultipartUpload(KEY, "up-1", [
      { partNumber: 2, etag: '"b"' },
      { partNumber: 1, etag: '"a"' },
    ]);

    const request = lastRequest();
    expect(request.method).toBe("POST");
    expect(request.url).toBe(`${BUCKET_URL}/${KEY}?uploadId=up-1`);
    const body = await request.text();
    expect(body).toContain(
      '<Part><PartNumber>1</PartNumber><ETag>"a"</ETag></Part><Part><PartNumber>2</PartNumber><ETag>"b"</ETag></Part>',
    );

    fetchMock.mockResolvedValue(new Response("<Error><Code>InvalidPart</Code></Error>", { status: 400 }));
    const failure = await completeMultipartUpload(KEY, "up-1", [{ partNumber: 1, etag: '"a"' }]).catch((e) => e);
    expect(failure).toBeInstanceOf(R2Error);
    expect(failure.status).toBe(400);
    expect(failure.message).not.toContain("r2-secret-value");
    expect(failure.message).not.toContain("key-id");
  });

  it("treats an error inside a 200 answer as a failure", async () => {
    fetchMock.mockResolvedValue(new Response("<Error><Code>InternalError</Code></Error>"));

    await expect(completeMultipartUpload(KEY, "up-1", [{ partNumber: 1, etag: '"a"' }])).rejects.toBeInstanceOf(
      R2Error,
    );
  });

  it("lists uploaded parts", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        "<ListPartsResult><UploadId>up-1</UploadId>" +
          "<Part><PartNumber>1</PartNumber><LastModified>2026-12-22T10:00:00.000Z</LastModified><ETag>&quot;a&quot;</ETag><Size>8388608</Size></Part>" +
          '<Part><PartNumber>2</PartNumber><LastModified>2026-12-22T10:00:01.000Z</LastModified><ETag>"b"</ETag><Size>1024</Size></Part>' +
          "</ListPartsResult>",
      ),
    );

    await expect(listUploadedParts(KEY, "up-1")).resolves.toEqual([
      { partNumber: 1, etag: '"a"', size: 8388608 },
      { partNumber: 2, etag: '"b"', size: 1024 },
    ]);
    expect(lastRequest().method).toBe("GET");
    expect(lastRequest().url).toBe(`${BUCKET_URL}/${KEY}?uploadId=up-1`);
  });

  it("aborts an upload, quietly when it's already gone", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await abortMultipartUpload(KEY, "up-1");
    expect(lastRequest().method).toBe("DELETE");
    expect(lastRequest().url).toBe(`${BUCKET_URL}/${KEY}?uploadId=up-1`);

    fetchMock.mockResolvedValue(new Response("<Error><Code>NoSuchUpload</Code></Error>", { status: 404 }));
    await expect(abortMultipartUpload(KEY, "up-1")).resolves.toBeUndefined();
  });

  it("signs a playback link for an hour; deletes quietly when already gone", async () => {
    const url = new URL(await signGetUrl(KEY));
    expect(`${url.origin}${url.pathname}`).toBe(`${BUCKET_URL}/${KEY}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);

    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    await expect(deleteObject(KEY)).resolves.toBeUndefined();
    expect(lastRequest().method).toBe("DELETE");
    expect(lastRequest().url).toBe(`${BUCKET_URL}/${KEY}`);

    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    await expect(deleteObject(KEY)).rejects.toBeInstanceOf(R2Error);
  });

  it("refuses to work without settings", async () => {
    vi.stubEnv("R2_LIVE_BUCKET", "");

    await expect(signGetUrl(KEY)).rejects.toBeInstanceOf(R2Error);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
