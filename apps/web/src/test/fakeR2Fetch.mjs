// Preloaded (node --import) by check-live-storage.test.ts: answers the
// storage check like R2 does, without the network.
//
// FAKE_R2_CORS: "good" (default), "no-expose" (ETag not exposed on
// uploads), "no-headers" (Content-Type not allowed in the preflight).

const mode = process.env.FAKE_R2_CORS ?? "good";
const MiB = 1024 * 1024;

globalThis.fetch = async (input, init = {}) => {
  const request = input instanceof Request ? input : new Request(input, init);
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const cors = (extra = {}) => (origin ? { "access-control-allow-origin": origin, ...extra } : {});

  if (request.method === "OPTIONS") {
    const asked = (request.headers.get("access-control-request-headers") ?? "").toLowerCase();
    if (mode === "no-headers" && asked.includes("content-type")) return new Response(null, { status: 403 });
    // Like S3 and R2: the preflight says what may be sent, nothing about exposed headers.
    return new Response(null, {
      status: 200,
      headers: cors({ "access-control-allow-methods": "PUT, GET", "access-control-allow-headers": asked }),
    });
  }
  if (request.method === "POST" && url.searchParams.has("uploads")) {
    return new Response("<InitiateMultipartUploadResult><UploadId>up-1</UploadId></InitiateMultipartUploadResult>");
  }
  if (request.method === "PUT") {
    const expose = mode === "no-expose" ? {} : { "access-control-expose-headers": "ETag" };
    return new Response(null, { status: 200, headers: { etag: `"e-${url.searchParams.get("partNumber")}"`, ...cors(expose) } });
  }
  if (request.method === "POST") return new Response("<CompleteMultipartUploadResult></CompleteMultipartUploadResult>");
  if (request.method === "HEAD") return new Response(null, { status: 200, headers: { "content-length": String(5 * MiB + 1024) } });
  if (request.method === "DELETE") return new Response(null, { status: 204 });
  return new Response("<Error>unexpected</Error>", { status: 400 });
};
