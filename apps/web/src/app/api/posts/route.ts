import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  CreatePostSchema,
  extractHashtags,
  loadPosts,
  mediaKindForPath,
  POST_SELECT,
  readCursor,
  readFileStart,
  reelProblem,
  scheduleProblem,
  removePostFiles,
  sniffMediaKind,
  toApiPosts,
  type FeedKind,
  type PostMedia,
  type PostRow,
} from "@/lib/posts";
import { notifyDuePosts, notifyPostMentions } from "@/lib/post-publishing";
import { MAX_POST_SEARCH_LENGTH } from "@/lib/posts-shared";
import { isUuid } from "@/lib/profiles/profile";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/posts?feed=&userId=&reels=1&tag=&before=
 * ============================================================
 *
 * data: { posts: ApiPost[], nextCursor }
 *   feed=home (default)  me, friends, public posts of people I follow
 *   feed=reels           reels I may see
 *   feed=explore&tag=    posts I may see, optionally with #tag
 *   feed=saved           posts I saved
 *   userId=…&reels=1     one person's posts (or reels)
 * Newest first, 10 per page.
 */
const FEEDS: FeedKind[] = ["home", "reels", "explore", "saved", "drafts"];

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

  const feedParam = url.searchParams.get("feed") ?? "home";

  if (!userId && !FEEDS.includes(feedParam as FeedKind)) {
    return jsonError("Unknown feed", 400);
  }

  const tag = url.searchParams.get("tag")?.replace(/^#/, "").toLowerCase() || null;

  if (tag && !/^[\p{L}\p{M}\p{N}_]{1,50}$/u.test(tag)) {
    return jsonError("Invalid hashtag", 400);
  }

  const search = url.searchParams.get("q")?.trim().slice(0, MAX_POST_SEARCH_LENGTH) || null;

  try {
    const supabase = createSupabaseAdminClient();
    await notifyDuePosts(supabase);

    const page = await loadPosts(supabase, user.id, {
      feed: userId ? "author" : (feedParam as FeedKind),
      authorId: userId ?? undefined,
      reelsOnly: url.searchParams.get("reels") === "1",
      tag,
      search,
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
 * Body { caption?, visibility?, isReel?,
 *        media?: [{ path, width?, height?, posterPath?, duration? }] }
 * data: ApiPost  (201)
 *
 * Every path must be a file I uploaded through
 * /api/posts/uploads whose real content matches its type
 * (posters: photos). A reel is exactly one video. People
 * @mentioned in the caption who can see the post are told.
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

  const { caption, visibility, isReel, publish, scheduledAt } = parsed.data;

  if (publish === "schedule") {
    const problem = scheduleProblem(scheduledAt ?? "");
    if (problem) return jsonError(problem, 400);
  }

  const supabase = createSupabaseAdminClient();
  const media: PostMedia[] = [];
  const seen = new Set<string>();

  // Every file to check: [path, expected kind].
  const files: [string, "image" | "video"][] = [];

  for (const item of parsed.data.media) {
    const kind = mediaKindForPath(item.path, user.id);
    const posterKind = item.posterPath ? mediaKindForPath(item.posterPath, user.id) : null;

    if (!kind || seen.has(item.path) || (item.posterPath && (kind !== "video" || posterKind !== "image"))) {
      return jsonError("Invalid photo or video", 400);
    }

    seen.add(item.path);
    files.push([item.path, kind]);

    if (item.posterPath) {
      if (seen.has(item.posterPath)) return jsonError("Invalid photo or video", 400);
      seen.add(item.posterPath);
      files.push([item.posterPath, "image"]);
    }

    media.push({
      path: item.path,
      kind,
      ...(item.width && item.height ? { width: item.width, height: item.height } : {}),
      ...(item.posterPath ? { poster: item.posterPath } : {}),
      ...(kind === "video" && item.duration !== undefined ? { duration: Math.round(item.duration * 10) / 10 } : {}),
    });
  }

  if (isReel) {
    const problem = reelProblem(media);
    if (problem) return jsonError(problem, 400);
  }

  // The files exist and really are photos / videos.
  const starts = await Promise.all(files.map(([path]) => readFileStart(supabase, path)));

  for (const [index, bytes] of starts.entries()) {
    if (!bytes) {
      return jsonError("An upload did not finish. Try again.", 400);
    }

    if (sniffMediaKind(bytes) !== files[index][1]) {
      await removePostFiles(supabase, [files[index][0]]);
      return jsonError("Unsupported photo or video", 400);
    }
  }

  const { data, error } = await supabase
    .from("posts")
    .insert({
      user_id: user.id,
      caption: caption || null,
      visibility,
      media,
      is_reel: isReel,
      hashtags: extractHashtags(caption),
      is_draft: publish === "draft",
      // Scheduled: dated in the future, hidden from others until then.
      ...(publish === "schedule" ? { created_at: new Date(scheduledAt!).toISOString(), notify_pending: true } : {}),
    })
    .select(POST_SELECT)
    .single();

  if (error || !data) {
    console.error("Failed to save post:", error);
    return jsonError("Failed to share the post", 500);
  }

  const row = data as PostRow;
  const [post] = await toApiPosts(supabase, user.id, [row]);

  if (publish === "now") {
    await notifyPostMentions(supabase, row);
  }

  return NextResponse.json({ success: true, data: post }, { status: 201 });
}
