import { requireUser } from "@/lib/auth/requireUser";
import { liveReady } from "@/lib/live/config";
import {
  endLive,
  endStaleLives,
  HOST_SILENCE_MS,
  isMissingLiveTable,
  LIVE_SELECT,
  LIVE_TRACKS,
  loadHostProfiles,
  loadLiveFeed,
  MAX_LIVE_TITLE,
  toApiLive,
  type LiveRow,
} from "@/lib/live/lives";
import { createMultipartUpload } from "@/lib/live/r2";
import { jsonData, jsonError, LIVE_NOT_READY, readMids, readSdp } from "@/lib/live/route-helpers";
import { createSfuSession, publishTracks } from "@/lib/live/sfu";
import { schedulePush, sendPushToUsers } from "@/lib/push";
import { rateLimitResponse } from "@/lib/rate-limit";
import { getFriendIds } from "@/lib/stories";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/**
 * ============================================================
 * /api/lives
 * ============================================================
 *
 * GET  → data: LiveFeed — my live and my friends' lives now.
 *        Ends forgotten lives first (no cron).
 * POST { title?, offer, mids: { audio, video }, mime } → 201
 *        data: { live: ApiLive, answer, recording } — go live:
 *        publish the camera to Cloudflare and start the
 *        recording's upload. `mime` is what the browser records
 *        (null: it can't, so no recording).
 */

const START_FAILED = "Could not start the live. Please try again.";

/** "video/mp4;codecs=…" → "video/mp4"; anything else → null. */
function recordingMime(value: unknown): "video/mp4" | "video/webm" | null {
  if (typeof value !== "string") return null;
  const base = value.split(";")[0].trim().toLowerCase();
  return base === "video/mp4" || base === "video/webm" ? base : null;
}

export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  if (!liveReady()) {
    return jsonData({ ready: false, mine: null, friends: [] });
  }

  const supabase = createSupabaseAdminClient();

  try {
    await endStaleLives(supabase);
    return jsonData(await loadLiveFeed(supabase, user.id));
  } catch (error) {
    console.error("Failed to load lives:", error);
    return jsonError("Failed to load lives", 500);
  }
}

export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  if (!liveReady()) {
    return jsonError(LIVE_NOT_READY, 503);
  }

  const limited = rateLimitResponse("liveStart", user.id);

  if (limited) {
    return limited;
  }

  const body = await request.json().catch(() => null);
  const rawTitle = typeof body?.title === "string" ? body.title.trim() : "";
  const offer = readSdp(body?.offer);
  const mids = readMids(body?.mids);
  const mime = recordingMime(body?.mime);

  if (rawTitle.length > MAX_LIVE_TITLE) {
    return jsonError("Titles can be at most 100 characters", 400);
  }

  if (!offer || !mids) {
    return jsonError(START_FAILED, 400);
  }

  const title = rawTitle || null;
  const supabase = createSupabaseAdminClient();

  // One live at a time. A live I left without ending (closed the
  // tab, phone died) ends now instead of making me wait.
  const { data: existing, error: existingError } = await supabase
    .from("lives")
    .select(LIVE_SELECT)
    .eq("host_id", user.id)
    .eq("status", "live")
    .maybeSingle();

  if (existingError) {
    if (isMissingLiveTable(existingError)) return jsonError(LIVE_NOT_READY, 503);
    console.error("Failed to check for a live:", existingError);
    return jsonError(START_FAILED, 500);
  }

  if (existing) {
    const current = existing as LiveRow;

    if (Date.now() - Date.parse(current.last_heartbeat_at) < HOST_SILENCE_MS) {
      return jsonError("You're already live", 409);
    }

    await endLive(supabase, current);
  }

  const liveId = crypto.randomUUID();
  const recordingKey = mime ? `lives/${user.id}/${liveId}.${mime === "video/mp4" ? "mp4" : "webm"}` : null;

  const { data: inserted, error: insertError } = await supabase
    .from("lives")
    .insert({
      id: liveId,
      host_id: user.id,
      title,
      status: "live",
      recording_status: mime ? "recording" : "none",
      recording_key: recordingKey,
      recording_mime: mime,
    })
    .select(LIVE_SELECT)
    .single();

  if (insertError) {
    if (insertError.code === "23505") return jsonError("You're already live", 409);
    if (isMissingLiveTable(insertError)) return jsonError(LIVE_NOT_READY, 503);
    console.error("Failed to start a live:", insertError);
    return jsonError(START_FAILED, 500);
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
    console.error("Failed to publish a live:", error);
    const { error: removeError } = await supabase.from("lives").delete().eq("id", liveId);
    if (removeError) console.error("Failed to remove a live that didn't start:", removeError);
    return jsonError(START_FAILED, 502);
  }

  let uploadId: string | null = null;

  if (recordingKey && mime) {
    try {
      uploadId = await createMultipartUpload(recordingKey, mime);
    } catch (error) {
      // The live goes on; it just won't be saved.
      console.error("Failed to start a live recording:", error);
    }
  }

  const recordingStatus = !mime ? "none" : uploadId ? "recording" : "failed";
  const { error: saveError } = await supabase
    .from("lives")
    .update({ sfu_session_id: sessionId, recording_upload_id: uploadId, recording_status: recordingStatus })
    .eq("id", liveId);

  if (saveError) {
    console.error("Failed to save a live's session:", saveError);
    await supabase.from("lives").delete().eq("id", liveId);
    return jsonError(START_FAILED, 500);
  }

  const row: LiveRow = {
    ...(inserted as LiveRow),
    sfu_session_id: sessionId,
    recording_upload_id: uploadId,
    recording_status: recordingStatus,
  };

  let hosts;
  try {
    hosts = await loadHostProfiles(supabase, [user.id]);
  } catch (error) {
    console.error("Failed to load the host's profile:", error);
    hosts = new Map();
  }

  const host = hosts.get(user.id) ?? { id: user.id, username: "", displayName: "", avatarUrl: null };

  schedulePush(async () => {
    const friendIds = await getFriendIds(supabase, user.id);

    await sendPushToUsers(supabase, friendIds, {
      kind: "activity",
      title: `${host.displayName || "A friend"} is live`,
      body: title ?? "Tap to watch",
      url: `/?live=${liveId}`,
      tag: `live-${liveId}`,
    });
  });

  return jsonData({ live: toApiLive(row, host, 0), answer, recording: recordingStatus === "recording" }, 201);
}
