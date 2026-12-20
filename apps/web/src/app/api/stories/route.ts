import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { rateLimitResponse } from "@/lib/rate-limit";
import {
  deleteExpiredStories,
  IMAGE_EXTENSIONS,
  loadStoryFeed,
  MAX_STORY_IMAGE_BYTES,
  sniffImageType,
  STORY_BUCKET,
  STORY_SELECT,
  StoryCaptionSchema,
  TextStorySchema,
} from "@/lib/stories";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/** At most this many live stories per person. */
const MAX_LIVE_STORIES = 30;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/stories
 * ============================================================
 *
 * data: { mine: StoryGroup | null, friends: StoryGroup[] }
 * Live (under 24 h) stories of me and my friends.
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  try {
    const feed = await loadStoryFeed(createSupabaseAdminClient(), user.id);
    return NextResponse.json({ success: true, data: feed });
  } catch (error) {
    console.error("Failed to load stories:", error);
    return jsonError("Failed to load stories", 500);
  }
}

/**
 * ============================================================
 * POST /api/stories
 * ============================================================
 *
 * JSON      { text, background? }      → text story
 * multipart file=<image>, caption?     → photo story (≤ 10 MB)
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

  const supabase = createSupabaseAdminClient();

  await deleteExpiredStories(supabase, user.id).catch((error) =>
    console.error("Failed to clean up expired stories:", error),
  );

  const { count } = await supabase
    .from("stories")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gt("expires_at", new Date().toISOString());

  if ((count ?? 0) >= MAX_LIVE_STORIES) {
    return jsonError(`You can have at most ${MAX_LIVE_STORIES} stories at a time`, 400);
  }

  const contentType = request.headers.get("content-type") ?? "";
  let insert: Record<string, unknown>;
  let uploadedPath: string | null = null;

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");

    if (!(file instanceof File)) {
      return jsonError("Image file is required", 400);
    }

    if (file.size === 0 || file.size > MAX_STORY_IMAGE_BYTES) {
      return jsonError("Images can be at most 10 MB", 400);
    }

    const caption = StoryCaptionSchema.safeParse(form?.get("caption") ?? "");

    if (!caption.success) {
      return jsonError(caption.error.issues[0].message, 400);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniffImageType(bytes);

    if (!type) {
      return jsonError("Unsupported image type", 400);
    }

    uploadedPath = `${user.id}/${crypto.randomUUID()}.${IMAGE_EXTENSIONS[type]}`;

    const { error: uploadError } = await supabase.storage
      .from(STORY_BUCKET)
      .upload(uploadedPath, bytes, { contentType: type, upsert: false });

    if (uploadError) {
      console.error("Failed to upload story image:", uploadError);
      return jsonError("Failed to upload image", 500);
    }

    insert = { kind: "image", image_path: uploadedPath, text: caption.data || null };
  } else {
    const parsed = TextStorySchema.safeParse(await request.json().catch(() => null));

    if (!parsed.success) {
      return jsonError(parsed.error.issues[0]?.message ?? "Invalid story", 400);
    }

    insert = { kind: "text", text: parsed.data.text, background: parsed.data.background };
  }

  const { data, error } = await supabase
    .from("stories")
    .insert({ ...insert, user_id: user.id })
    .select(STORY_SELECT)
    .single();

  if (error) {
    console.error("Failed to save story:", error);

    if (uploadedPath) {
      await supabase.storage.from(STORY_BUCKET).remove([uploadedPath]);
    }

    return jsonError("Failed to post story", 500);
  }

  return NextResponse.json({ success: true, data: { id: (data as { id: string }).id } }, { status: 201 });
}
