import { NextResponse } from "next/server";

import {
  canWatchLive,
  countViewers,
  endLive,
  LIVE_COMMENT_SELECT,
  LIVE_TRACKS,
  loadHostProfiles,
  MAX_LIVE_VIEWERS,
  toApiLive,
  toApiLiveComment,
  VIEWER_WINDOW_MS,
  type LiveCommentRow,
} from "@/lib/live/lives";
import { hostIsGone, jsonData, jsonError, LIVE_ENDED, loadLiveForUser, readSdp } from "@/lib/live/route-helpers";
import { createSfuSession, pullTracks, renegotiate } from "@/lib/live/sfu";

interface RouteContext {
  params: Promise<{ liveId: string }>;
}

/**
 * ============================================================
 * /api/lives/[liveId]/watch — a friend watches
 * ============================================================
 *
 * POST → data: { sessionId, offer, live, recentComments } — the
 *      audience check, the viewer cap, then a new SFU session
 *      pulling the host's tracks. The viewer's row also opens
 *      the live's comments to them (Realtime read rule).
 * PUT { sessionId, answer } → the viewer's answer to the offer.
 */

const RECENT_COMMENTS = 50;
const JOIN_FAILED = "Could not open the live. Please try again.";

export async function POST(_request: Request, { params }: RouteContext) {
  const found = await loadLiveForUser(params);
  if (found.response) return found.response;

  const { live, supabase, userId } = found;
  const now = Date.now();

  if (live.status !== "live") {
    return jsonError(LIVE_ENDED, 410);
  }

  if (!(await canWatchLive(supabase, userId, live.host_id))) {
    return jsonError("Only the host's friends can watch", 403);
  }

  if (hostIsGone(live, now)) {
    await endLive(supabase, live);
    return jsonError(LIVE_ENDED, 410);
  }

  if (!live.sfu_session_id) {
    return jsonError(JOIN_FAILED, 409);
  }

  const windowStart = new Date(now - VIEWER_WINDOW_MS).toISOString();
  const [others, mine] = await Promise.all([
    supabase
      .from("live_viewers")
      .select("user_id", { count: "exact", head: true })
      .eq("live_id", live.id)
      .neq("user_id", userId)
      .gte("last_seen_at", windowStart),
    supabase.from("live_viewers").select("sfu_session_id").eq("live_id", live.id).eq("user_id", userId).maybeSingle(),
  ]);

  if (others.error || mine.error) {
    console.error("Failed to check a live's viewers:", others.error ?? mine.error);
    return jsonError(JOIN_FAILED, 500);
  }

  // Someone already let in may come back.
  if ((others.count ?? 0) >= MAX_LIVE_VIEWERS && !mine.data) {
    return jsonError("This live is full", 409);
  }

  let sessionId: string;
  let offer: string;
  let mids: string[];

  try {
    sessionId = await createSfuSession();
    ({ offerSdp: offer, mids } = await pullTracks(sessionId, live.sfu_session_id, [LIVE_TRACKS.audio, LIVE_TRACKS.video]));
  } catch (error) {
    console.error("Failed to pull a live:", error);
    return jsonError(JOIN_FAILED, 502);
  }

  const { error: saveError } = await supabase
    .from("live_viewers")
    .upsert(
      { live_id: live.id, user_id: userId, sfu_session_id: sessionId, sfu_mids: mids, last_seen_at: new Date(now).toISOString() },
      { onConflict: "live_id,user_id" },
    );

  if (saveError) {
    console.error("Failed to save a live viewer:", saveError);
    return jsonError(JOIN_FAILED, 500);
  }

  const [hosts, viewerCount, comments] = await Promise.all([
    loadHostProfiles(supabase, [live.host_id]).catch((error) => {
      console.error("Failed to load a live's host:", error);
      return new Map();
    }),
    countViewers(supabase, live.id, now),
    supabase
      .from("live_comments")
      .select(LIVE_COMMENT_SELECT)
      .eq("live_id", live.id)
      .eq("kind", "comment")
      .order("created_at", { ascending: false })
      .limit(RECENT_COMMENTS),
  ]);

  if (comments.error) console.error("Failed to load a live's comments:", comments.error);

  const host = hosts.get(live.host_id) ?? { id: live.host_id, username: "", displayName: "", avatarUrl: null };
  const recentComments = ((comments.data ?? []) as LiveCommentRow[]).map(toApiLiveComment).reverse();

  return jsonData({ sessionId, offer, live: toApiLive(live, host, viewerCount), recentComments });
}

export async function PUT(request: Request, { params }: RouteContext) {
  const found = await loadLiveForUser(params);
  if (found.response) return found.response;

  const { live, supabase, userId } = found;
  const body = await request.json().catch(() => null);
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
  const answer = readSdp(body?.answer);

  const { data: mine, error } = await supabase
    .from("live_viewers")
    .select("sfu_session_id")
    .eq("live_id", live.id)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load a live viewer:", error);
    return jsonError(JOIN_FAILED, 500);
  }

  // Only the session this viewer was given.
  if (!mine || !sessionId || (mine as { sfu_session_id: string | null }).sfu_session_id !== sessionId) {
    return jsonError("Only the host's friends can watch", 403);
  }

  if (!answer) {
    return jsonError(JOIN_FAILED, 400);
  }

  try {
    await renegotiate(sessionId, answer);
  } catch (error) {
    console.error("Failed to answer a live:", error);
    return jsonError(JOIN_FAILED, 502);
  }

  return NextResponse.json({ success: true });
}
