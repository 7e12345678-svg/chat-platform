import {
  LIVE_COMMENT_SELECT,
  MAX_LIVE_COMMENT,
  toApiLiveComment,
  VIEWER_WINDOW_MS,
  type LiveCommentRow,
} from "@/lib/live/lives";
import { jsonData, jsonError, LIVE_ENDED, loadLiveForUser } from "@/lib/live/route-helpers";

interface RouteContext {
  params: Promise<{ liveId: string }>;
}

/**
 * ============================================================
 * POST /api/lives/[liveId]/comments { kind, text? }
 * ============================================================
 *
 * → 201 data: { comment: ApiLiveComment } — a comment (1–300
 *   characters) or a heart, from the host or a viewer watching
 *   now. Everyone watching gets it through Realtime.
 */

export async function POST(request: Request, { params }: RouteContext) {
  const body = await request.json().catch(() => null);
  const kind = body?.kind;

  if (kind !== "comment" && kind !== "heart") {
    return jsonError("Invalid comment", 400);
  }

  const found = await loadLiveForUser(params, { limit: kind === "heart" ? "liveHeart" : "liveComment" });
  if (found.response) return found.response;

  const { live, supabase, userId } = found;

  if (live.status !== "live") {
    return jsonError(LIVE_ENDED, 410);
  }

  if (live.host_id !== userId) {
    const { data: viewer, error } = await supabase
      .from("live_viewers")
      .select("last_seen_at")
      .eq("live_id", live.id)
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      console.error("Failed to load a live viewer:", error);
      return jsonError("Failed to send", 500);
    }

    const lastSeen = (viewer as { last_seen_at?: string } | null)?.last_seen_at;

    if (!lastSeen || Date.now() - Date.parse(lastSeen) > VIEWER_WINDOW_MS) {
      return jsonError("Join the live first", 403);
    }
  }

  let text: string | null = null;

  if (kind === "comment") {
    text = typeof body?.text === "string" ? body.text.trim() : "";

    if (!text) {
      return jsonError("Write a comment", 400);
    }

    if (text.length > MAX_LIVE_COMMENT) {
      return jsonError("Comments can be at most 300 characters", 400);
    }
  }

  const { data: profile } = await supabase.from("profiles").select("display_name").eq("id", userId).maybeSingle();
  const authorName = (profile as { display_name?: string } | null)?.display_name || "Someone";

  const { data, error } = await supabase
    .from("live_comments")
    .insert({ live_id: live.id, user_id: userId, author_name: authorName, kind, text })
    .select(LIVE_COMMENT_SELECT)
    .single();

  if (error) {
    console.error("Failed to save a live comment:", error);
    return jsonError("Failed to send", 500);
  }

  return jsonData({ comment: toApiLiveComment(data as LiveCommentRow) }, 201);
}
