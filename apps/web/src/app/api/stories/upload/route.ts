import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { rateLimitResponse } from "@/lib/rate-limit";
import { STORY_BUCKET, STORY_VIDEO_TYPES, storyVideoProblem, StoryUploadSchema } from "@/lib/stories";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/stories/upload
 * ============================================================
 *
 * Body { type, size }  (a video)
 * data: { path, signedUrl }
 *
 * Videos are too big to pass through the API: the browser PUTs
 * the file to this signed URL (my own folder of the private
 * "stories" bucket), then sends the path to POST /api/stories.
 * The bucket enforces the size and type limits again.
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("story", user.id);

  if (limited) {
    return limited;
  }

  const parsed = StoryUploadSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError("Invalid upload", 400);
  }

  const problem = storyVideoProblem(parsed.data);

  if (problem) {
    return jsonError(problem, 400);
  }

  const path = `${user.id}/${crypto.randomUUID()}.${STORY_VIDEO_TYPES[parsed.data.type]}`;
  const { data, error } = await createSupabaseAdminClient().storage.from(STORY_BUCKET).createSignedUploadUrl(path);

  if (error || !data) {
    console.error("Failed to create story upload URL:", error);
    return jsonError("Could not start the upload", 500);
  }

  return NextResponse.json({ success: true, data: { path, signedUrl: data.signedUrl } });
}
