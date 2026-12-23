import { canWatchLive } from "@/lib/live/lives";
import { signGetUrl } from "@/lib/live/r2";
import { jsonData, jsonError, loadLiveForUser } from "@/lib/live/route-helpers";

interface RouteContext {
  params: Promise<{ liveId: string }>;
}

/**
 * ============================================================
 * GET /api/lives/[liveId]/recording — watch a saved live again
 * ============================================================
 *
 * → data: { url, mime } — a one-hour link to the video, for the
 *   host or a friend (checked now, so an unfriend or a block
 *   takes effect at once).
 */

const GONE = "This live video is no longer available";

export async function GET(_request: Request, { params }: RouteContext) {
  const found = await loadLiveForUser(params);
  if (found.response) return found.response;

  const { live, supabase, userId } = found;

  if (!(await canWatchLive(supabase, userId, live.host_id))) {
    return jsonError("Only the host's friends can watch", 403);
  }

  const expired = !live.expires_at || Date.parse(live.expires_at) <= Date.now();

  if (live.status !== "ended" || live.recording_status !== "ready" || !live.recording_key || expired) {
    return jsonError(GONE, 404);
  }

  try {
    return jsonData({ url: await signGetUrl(live.recording_key, 3600), mime: live.recording_mime ?? "video/mp4" });
  } catch (error) {
    console.error("Failed to sign a live video link:", error);
    return jsonError("Failed to open the live video", 500);
  }
}
