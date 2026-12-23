import { NextResponse } from "next/server";

import { LIVE_TRACKS } from "@/lib/live/lives";
import { deleteObject } from "@/lib/live/r2";
import { jsonData, jsonError, LIVE_ENDED, loadHostLive, readMids, readSdp } from "@/lib/live/route-helpers";
import { createSfuSession, publishTracks } from "@/lib/live/sfu";

interface RouteContext {
  params: Promise<{ liveId: string }>;
}

/**
 * ============================================================
 * /api/lives/[liveId]
 * ============================================================
 *
 * PUT { offer, mids } → data: { answer } — the host's network
 *     dropped: publish the camera again on a new session.
 *     Viewers whose video stalls join again and pull from it.
 * DELETE → the host removes a saved live (video and all).
 */

export async function PUT(request: Request, { params }: RouteContext) {
  const found = await loadHostLive(params);
  if (found.response) return found.response;

  const { live, supabase } = found;

  if (live.status !== "live") {
    return jsonError(LIVE_ENDED, 410);
  }

  const body = await request.json().catch(() => null);
  const offer = readSdp(body?.offer);
  const mids = readMids(body?.mids);

  if (!offer || !mids) {
    return jsonError("Could not reconnect the live", 400);
  }

  let sessionId: string;
  let answer: string;

  try {
    sessionId = await createSfuSession();
    answer = await publishTracks(sessionId, offer, [
      { mid: mids.audio, trackName: LIVE_TRACKS.audio },
      { mid: mids.video, trackName: LIVE_TRACKS.video },
    ]);
  } catch (error) {
    console.error("Failed to publish a live again:", error);
    return jsonError("Could not reconnect the live", 502);
  }

  const { error } = await supabase
    .from("lives")
    .update({ sfu_session_id: sessionId, last_heartbeat_at: new Date().toISOString() })
    .eq("id", live.id)
    .eq("status", "live");

  if (error) {
    console.error("Failed to save a live's new session:", error);
    return jsonError("Could not reconnect the live", 500);
  }

  return jsonData({ answer });
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const found = await loadHostLive(params);
  if (found.response) return found.response;

  const { live, supabase, userId } = found;

  if (live.status === "live") {
    return jsonError("End the live first", 409);
  }

  if (live.recording_key) {
    try {
      await deleteObject(live.recording_key);
    } catch (error) {
      console.error("Failed to delete a live video:", error);
      return jsonError("Failed to delete the live video", 502);
    }
  }

  const { error } = await supabase.from("lives").delete().eq("id", live.id).eq("host_id", userId);

  if (error) {
    console.error("Failed to delete a live:", error);
    return jsonError("Failed to delete the live video", 500);
  }

  return NextResponse.json({ success: true });
}
