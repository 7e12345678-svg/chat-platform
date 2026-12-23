import { canWatchLive, countViewers, dropViewers, endLive, type LiveViewerSession } from "@/lib/live/lives";
import { hostIsGone, jsonData, jsonError, loadLiveForUser } from "@/lib/live/route-helpers";

interface RouteContext {
  params: Promise<{ liveId: string }>;
}

/**
 * ============================================================
 * POST /api/lives/[liveId]/watch/heartbeat — a viewer, every 15 s
 * ============================================================
 *
 * → data: { status: "live" | "ended", viewerCount }
 *
 * Keeps the viewer counted. Someone unfriended or blocked during
 * the live is let go (403): Cloudflare stops sending them the
 * video, and their row goes, which also closes the comments.
 */

export async function POST(_request: Request, { params }: RouteContext) {
  const found = await loadLiveForUser(params);
  if (found.response) return found.response;

  const { live, supabase, userId } = found;
  const now = Date.now();

  const { data: mine, error } = await supabase
    .from("live_viewers")
    .select("user_id, sfu_session_id, sfu_mids")
    .eq("live_id", live.id)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load a live viewer:", error);
    return jsonError("Failed to update the live", 500);
  }

  if (!mine) {
    return jsonError("Join the live first", 403);
  }

  if (live.status !== "live") {
    return jsonData({ status: "ended", viewerCount: 0 });
  }

  if (hostIsGone(live, now)) {
    await endLive(supabase, live);
    return jsonData({ status: "ended", viewerCount: 0 });
  }

  if (!(await canWatchLive(supabase, userId, live.host_id))) {
    await dropViewers(supabase, live.id, [mine as LiveViewerSession]);
    return jsonError("Only the host's friends can watch", 403);
  }

  const { error: seenError } = await supabase
    .from("live_viewers")
    .update({ last_seen_at: new Date(now).toISOString() })
    .eq("live_id", live.id)
    .eq("user_id", userId);

  if (seenError) {
    console.error("Failed to save a live viewer's heartbeat:", seenError);
    return jsonError("Failed to update the live", 500);
  }

  return jsonData({ status: "live", viewerCount: await countViewers(supabase, live.id, now) });
}
