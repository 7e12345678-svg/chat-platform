import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  CreatePostSchema,
  loadPosts,
  mediaKindForPath,
  POST_SELECT,
  readCursor,
  readFileStart,
  removePostFiles,
  sniffMediaKind,
  toApiPosts,
  type PostMedia,
  type PostRow,
} from "@/lib/posts";
import { isUuid } from "@/lib/profiles/profile";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/posts?userId=&before=
 * ============================================================
 *
 * data: { posts: ApiPost[], nextCursor }
 * Without userId: my posts and my friends' posts. With userId:
 * that person's posts I may see. Newest first, 10 per page.
 */
export async function GET(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const url = new URL(request.url);
  const userId = url.searchParams.get("userId");

  if (userId && !isUuid(userId)) {
    return jsonError("Invalid user", 400);
  }

  try {
    const page = await loadPosts(createSupabaseAdminClient(), user.id, {
      authorId: userId ?? undefined,
      before: readCursor(url.searchParams.get("before")),
    });

    return NextResponse.json({ success: true, data: page });
  } catch (error) {
    console.error("Failed to load posts:", error);
    return jsonError("Failed to load posts", 500);
  }
}

/**
 * ============================================================
 * POST /api/posts
 * ============================================================
 *
 * Body { caption?, visibility?, media?: [{ path, width?, height? }] }
 * data: ApiPost  (201)
 *
 * Every path must be a file I uploaded through
 * /api/posts/uploads whose real content matches its type.
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("post", user.id);

  if (limited) {
    return limited;
  }

  const parsed = CreatePostSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid post", 400);
  }

  const { caption, visibility } = parsed.data;
  const supabase = createSupabaseAdminClient();
  const media: PostMedia[] = [];
  const seen = new Set<string>();

  for (const item of parsed.data.media) {
    const kind = mediaKindForPath(item.path, user.id);

    if (!kind || seen.has(item.path)) {
      return jsonError("Invalid photo or video", 400);
    }

    seen.add(item.path);
    media.push({
      path: item.path,
      kind,
      ...(item.width && item.height ? { width: item.width, height: item.height } : {}),
    });
  }

  // The files exist and really are photos / videos.
  const starts = await Promise.all(media.map((item) => readFileStart(supabase, item.path)));

  for (const [index, bytes] of starts.entries()) {
    if (!bytes) {
      return jsonError("An upload did not finish. Try again.", 400);
    }

    if (sniffMediaKind(bytes) !== media[index].kind) {
      await removePostFiles(supabase, [media[index].path]);
      return jsonError("Unsupported photo or video", 400);
    }
  }

  const { data, error } = await supabase
    .from("posts")
    .insert({ user_id: user.id, caption: caption || null, visibility, media })
    .select(POST_SELECT)
    .single();

  if (error || !data) {
    console.error("Failed to save post:", error);
    return jsonError("Failed to share the post", 500);
  }

  const [post] = await toApiPosts(supabase, user.id, [data as PostRow]);

  return NextResponse.json({ success: true, data: post }, { status: 201 });
}
