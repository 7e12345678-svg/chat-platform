import { countViewers, dropLostViewers, endLive, LIVE_GRACE_MS, LIVE_MAX_MS } from "@/lib/live/lives";
import { jsonData, jsonError, loadHostLive } from "@/lib/live/route-helpers";

interface RouteContext {
  params: Promise<{ liveId: string }>;
}

/**
 * ============================================================
 * POST /api/lives/[liveId]/heartbeat — the host, every 15 s
 * ============================================================
 *
 * → data: { status: "live" | "ended", viewerCount }
 *
 * A host silent for a minute has left (the live ends). The
 * host's app ends the live at its hour; past that and a short
 * grace, the server ends it here.
 */

export async function POST(_request: Request, { params }: RouteContext) {
  const found = await loadHostLive(params);
  if (found.response) return found.response;

  const { live, supabase } = found;
  const now = Date.now();

  if (live.status !== "live") {
    return jsonData({ status: "ended", viewerCount: 0 });
  }

  if (now - Date.parse(live.started_at) >= LIVE_MAX_MS + LIVE_GRACE_MS) {
    await endLive(supabase, live, { now });
    return jsonData({ status: "ended", viewerCount: 0 });
  }

  const { error } = await supabase
    .from("lives")
    .update({ last_heartbeat_at: new Date(now).toISOString() })
    .eq("id", live.id)
    .eq("status", "live");

  if (error) {
    console.error("Failed to save a live's heartbeat:", error);
    return jsonError("Failed to update the live", 500);
  }

  // Unfriended, blocked or gone-quiet viewers stop getting the video.
  await dropLostViewers(supabase, live, now);

  return jsonData({ status: "live", viewerCount: await countViewers(supabase, live.id, now) });
}
