import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { POST_BUCKET, POST_MEDIA_TYPES, UploadRequestSchema, validatePostFile } from "@/lib/posts";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/posts/uploads
 * ============================================================
 *
 * Body { files: [{ type, size }] }  (1–10)
 * data: { uploads: [{ path, signedUrl, kind }] }
 *
 * One signed upload URL per file, under my own folder of the
 * "posts" bucket. The browser PUTs each file to its URL, then
 * sends the paths to POST /api/posts. The bucket enforces the
 * size and type limits again on upload.
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("postUpload", user.id);

  if (limited) {
    return limited;
  }

  const parsed = UploadRequestSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid upload", 400);
  }

  for (const file of parsed.data.files) {
    const problem = validatePostFile(file);

    if (problem) {
      return jsonError(problem, 400);
    }
  }

  const bucket = createSupabaseAdminClient().storage.from(POST_BUCKET);
  const uploads = [];

  for (const file of parsed.data.files) {
    const [kind, extension] = POST_MEDIA_TYPES[file.type];
    const path = `${user.id}/${crypto.randomUUID()}.${extension}`;
    const { data, error } = await bucket.createSignedUploadUrl(path);

    if (error || !data) {
      console.error("Failed to create upload URL:", error);
      return jsonError("Could not start the upload", 500);
    }

    uploads.push({ path, signedUrl: data.signedUrl, kind });
  }

  return NextResponse.json({ success: true, data: { uploads } });
}
