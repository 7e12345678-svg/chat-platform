import type { SupabaseClient } from "@supabase/supabase-js";

import { liveReady } from "@/lib/live/config";
import {
  abortMultipartUpload,
  completeMultipartUpload,
  listUploadedParts,
  type UploadedPart,
} from "@/lib/live/r2";
import {
  HOST_SILENCE_MS,
  LIVE_GRACE_MS,
  LIVE_HEARTBEAT_MS,
  LIVE_MAX_MS,
  MAX_RECORDING_PARTS,
  RECORDING_KEEP_DAYS,
  RECORDING_PART_BYTES,
  VIEWER_WINDOW_MS,
  type ApiLive,
  type ApiLiveComment,
  type LiveFeed,
} from "@/lib/live/shared";
import { closeTracks } from "@/lib/live/sfu";
import { mapProfileRow, PROFILE_SELECT, type Profile, type ProfileRow } from "@/lib/profiles/profile";
import { getFriendIds } from "@/lib/stories";

/* ============================================================
 * LIVE VIDEO RULES (server only)
 *
 * - Audience: the host and their friends (getFriendIds already
 *   leaves out anyone blocked either way).
 * - A live ends when the host ends it, or — with no cron — the
 *   next time anyone asks after the host went silent for a
 *   minute or the live ran past its hour (plus LIVE_GRACE_MS). Ending completes the
 *   recording from the parts R2 already holds.
 * ============================================================ */

export * from "@/lib/live/shared";

export const LIVE_SELECT =
  "id, host_id, title, status, sfu_session_id, started_at, last_heartbeat_at, ended_at, duration_ms, recording_status, recording_key, recording_upload_id, recording_mime, recording_bytes, expires_at";

export interface LiveRow {
  id: string;
  host_id: string;
  title: string | null;
  status: "live" | "ended";
  sfu_session_id: string | null;
  started_at: string;
  last_heartbeat_at: string;
  ended_at: string | null;
  duration_ms: number | null;
  recording_status: "none" | "recording" | "ready" | "failed";
  recording_key: string | null;
  recording_upload_id: string | null;
  recording_mime: string | null;
  recording_bytes: number | null;
  expires_at: string | null;
}

export interface LiveCommentRow {
  id: string;
  live_id: string;
  user_id: string;
  author_name: string | null;
  kind: "comment" | "heart" | "ended";
  text: string | null;
  created_at: string;
}

export const LIVE_COMMENT_SELECT = "id, live_id, user_id, author_name, kind, text, created_at";

const MISSING_TABLE = new Set(["PGRST205", "42P01"]);
const DAY_MS = 24 * 60 * 60 * 1000;

/** Live isn't set up in the database yet (migration not run). */
export function isMissingLiveTable(error: { code?: string } | null | undefined): boolean {
  return Boolean(error?.code && MISSING_TABLE.has(error.code));
}

const iso = (time: number) => new Date(time).toISOString();

export function toApiLive(row: LiveRow, host: Profile, viewerCount: number): ApiLive {
  return {
    id: row.id,
    host,
    title: row.title,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    viewerCount,
  };
}

export function toApiLiveComment(row: LiveCommentRow): ApiLiveComment {
  return {
    id: row.id,
    liveId: row.live_id,
    userId: row.user_id,
    authorName: row.author_name,
    kind: row.kind,
    text: row.text,
    createdAt: row.created_at,
  };
}

/** The host and their friends may watch (and watch again). */
export async function canWatchLive(supabase: SupabaseClient, viewerId: string, hostId: string): Promise<boolean> {
  if (viewerId === hostId) return true;
  return (await getFriendIds(supabase, hostId)).includes(viewerId);
}

/** Viewers seen in the last 45 seconds. */
export async function countViewers(supabase: SupabaseClient, liveId: string, now = Date.now()): Promise<number> {
  const { count, error } = await supabase
    .from("live_viewers")
    .select("user_id", { count: "exact", head: true })
    .eq("live_id", liveId)
    .gte("last_seen_at", iso(now - VIEWER_WINDOW_MS));

  if (error) {
    if (!isMissingLiveTable(error)) console.error("Failed to count live viewers:", error);
    return 0;
  }

  return count ?? 0;
}

/** A viewer's place on the video server. */
export interface LiveViewerSession {
  user_id: string;
  sfu_session_id: string | null;
  sfu_mids: string[] | null;
}

/**
 * Stops sending the live to these viewers (Cloudflare closes their
 * tracks whatever their browser does) and removes them, which also
 * closes the comments to them.
 */
export async function dropViewers(supabase: SupabaseClient, liveId: string, viewers: LiveViewerSession[]): Promise<void> {
  if (viewers.length === 0) return;

  await Promise.all(
    viewers.map(async (viewer) => {
      if (!viewer.sfu_session_id || !viewer.sfu_mids?.length) return;

      try {
        await closeTracks(viewer.sfu_session_id, viewer.sfu_mids);
      } catch (error) {
        // Their session may be gone already; the row goes anyway.
        console.warn("Could not close a live viewer's tracks:", error);
      }
    }),
  );

  const { error } = await supabase
    .from("live_viewers")
    .delete()
    .eq("live_id", liveId)
    .in(
      "user_id",
      viewers.map((viewer) => viewer.user_id),
    );

  if (error) console.error("Failed to remove live viewers:", error);
}

/**
 * On the host's heartbeat: cuts off viewers who are no longer the
 * host's friends (unfriended or blocked) or stopped saying they're
 * watching. Watching needs a viewer heartbeat, and that checks the
 * audience every time, so a changed app can't keep the video.
 */
export async function dropLostViewers(supabase: SupabaseClient, live: LiveRow, now = Date.now()): Promise<void> {
  const { data, error } = await supabase
    .from("live_viewers")
    .select("user_id, sfu_session_id, sfu_mids, last_seen_at")
    .eq("live_id", live.id);

  if (error) {
    if (!isMissingLiveTable(error)) console.error("Failed to load live viewers:", error);
    return;
  }

  const viewers = (data ?? []) as (LiveViewerSession & { last_seen_at: string })[];
  if (viewers.length === 0) return;

  const audience = new Set([live.host_id, ...(await getFriendIds(supabase, live.host_id))]);
  const lost = viewers.filter(
    (viewer) => !audience.has(viewer.user_id) || Date.parse(viewer.last_seen_at) < now - VIEWER_WINDOW_MS,
  );

  await dropViewers(supabase, live.id, lost);
}

/**
 * The recorder uploads parts 1, 2, 3… of exactly 8 MiB, the last
 * smaller, at most MAX_RECORDING_PARTS: a signed link can't limit
 * a part's size, so anything else is refused here.
 */
function isRecordersUpload(parts: { partNumber: number; size: number }[]): boolean {
  if (parts.length > MAX_RECORDING_PARTS) return false;

  return parts.every((part, index) => {
    const isLast = index === parts.length - 1;
    return (
      part.partNumber === index + 1 &&
      (isLast ? part.size > 0 && part.size <= RECORDING_PART_BYTES : part.size === RECORDING_PART_BYTES)
    );
  });
}

/** Finishes the R2 upload; the recording's new status and size. */
async function finishRecording(
  live: LiveRow,
  parts: UploadedPart[] | undefined,
): Promise<Pick<LiveRow, "recording_status" | "recording_bytes">> {
  const key = live.recording_key;
  const uploadId = live.recording_upload_id;
  if (!key || !uploadId) return { recording_status: "failed", recording_bytes: null };

  try {
    // R2's own list is the truth (and has the sizes); the host's
    // parts, when sent, say which of them count.
    const listed = await listUploadedParts(key, uploadId);
    const counted = parts
      ? listed.filter((part) => parts.some((sent) => sent.partNumber === part.partNumber))
      : listed;
    const ordered = [...counted].sort((a, b) => a.partNumber - b.partNumber);
    const chosen: UploadedPart[] = ordered.map(({ partNumber, etag }) => ({ partNumber, etag }));
    const bytes = ordered.reduce((sum, part) => sum + part.size, 0);

    if (chosen.length > 0 && !isRecordersUpload(ordered)) {
      // Not what the host's recorder makes: don't keep it for 30 days.
      console.warn(`Refused a live recording that isn't the recorder's (${chosen.length} parts, ${bytes} bytes)`);
      await abortMultipartUpload(key, uploadId).catch((error) =>
        console.error("Failed to drop a refused live recording:", error),
      );
      return { recording_status: "failed", recording_bytes: null };
    }

    if (chosen.length === 0) {
      await abortMultipartUpload(key, uploadId).catch((error) =>
        console.error("Failed to drop an empty live recording:", error),
      );
      return { recording_status: "none", recording_bytes: null };
    }

    await completeMultipartUpload(key, uploadId, chosen);
    return { recording_status: "ready", recording_bytes: bytes };
  } catch (error) {
    console.error("Failed to save a live recording:", error);
    return { recording_status: "failed", recording_bytes: null };
  }
}

/**
 * End a live once: whoever claims it (host, heartbeat past an
 * hour, or the stale sweep) completes the recording and tells
 * the viewers. Returns the ended row, or null when it was
 * already ended.
 *
 * `parts`: the host's own list of uploaded parts. Without it
 * (host gone), the parts R2 holds are used.
 */
export async function endLive(
  supabase: SupabaseClient,
  live: LiveRow,
  { now = Date.now(), parts }: { now?: number; parts?: UploadedPart[] } = {},
): Promise<LiveRow | null> {
  const startedAt = Date.parse(live.started_at);
  const durationMs = Math.max(0, Math.min(now - startedAt, LIVE_MAX_MS));

  const { data, error } = await supabase
    .from("lives")
    .update({
      status: "ended",
      ended_at: iso(now),
      duration_ms: durationMs,
      expires_at: iso(now + RECORDING_KEEP_DAYS * DAY_MS),
    })
    .eq("id", live.id)
    .eq("status", "live")
    .select(LIVE_SELECT)
    .maybeSingle();

  if (error) {
    if (!isMissingLiveTable(error)) console.error("Failed to end a live:", error);
    return null;
  }

  if (!data) return null;

  let ended = data as LiveRow;

  if (ended.recording_status === "recording") {
    const recording = await finishRecording(ended, parts);
    const { error: saveError } = await supabase.from("lives").update(recording).eq("id", ended.id);
    if (saveError) console.error("Failed to save a live recording's status:", saveError);
    ended = { ...ended, ...recording };
  }

  const { error: noticeError } = await supabase
    .from("live_comments")
    .insert({ live_id: ended.id, user_id: ended.host_id, author_name: null, kind: "ended", text: null });
  if (noticeError) console.error("Failed to tell viewers a live ended:", noticeError);

  return ended;
}

const STALE_BATCH = 20;
const MIN_INTERVAL_MS = 30_000;
let lastStaleSweep = 0;

/** Test helper: pretend the last sweep was at `at` (0: never). */
export function resetStaleLivesTimer(at = 0) {
  lastStaleSweep = at;
}

/**
 * End lives whose host went silent for a minute or that ran past
 * their hour. At most every 30 s per server. Returns how many ended.
 */
export async function endStaleLives(supabase: SupabaseClient, now = Date.now()): Promise<number> {
  if (now - lastStaleSweep < MIN_INTERVAL_MS) return 0;
  lastStaleSweep = now;

  const { data, error } = await supabase
    .from("lives")
    .select(LIVE_SELECT)
    .eq("status", "live")
    .or(`last_heartbeat_at.lt.${iso(now - HOST_SILENCE_MS)},started_at.lt.${iso(now - LIVE_MAX_MS - LIVE_GRACE_MS)}`)
    .limit(STALE_BATCH);

  if (error) {
    if (!isMissingLiveTable(error)) console.error("Failed to look for forgotten lives:", error);
    return 0;
  }

  let ended = 0;

  for (const row of (data ?? []) as LiveRow[]) {
    // When it really stopped: just after the last heartbeat, or at its hour.
    const endedAt = Math.min(
      now,
      Date.parse(row.last_heartbeat_at) + LIVE_HEARTBEAT_MS,
      Date.parse(row.started_at) + LIVE_MAX_MS,
    );

    if (await endLive(supabase, row, { now: endedAt })) ended += 1;
  }

  return ended;
}

/** Hosts' profiles by id. */
export async function loadHostProfiles(supabase: SupabaseClient, ids: string[]): Promise<Map<string, Profile>> {
  if (ids.length === 0) return new Map();

  const { data, error } = await supabase.from("profiles").select(PROFILE_SELECT).in("id", ids);
  if (error) throw new Error(`Failed to load live hosts: ${error.message}`);

  return new Map(((data ?? []) as ProfileRow[]).map((row) => [row.id, mapProfileRow(row)]));
}

/** My live and my friends' lives happening now. */
export async function loadLiveFeed(supabase: SupabaseClient, userId: string, now = Date.now()): Promise<LiveFeed> {
  const notReady: LiveFeed = { ready: false, mine: null, friends: [] };
  if (!liveReady()) return notReady;

  const friendIds = await getFriendIds(supabase, userId);

  const { data, error } = await supabase
    .from("lives")
    .select(LIVE_SELECT)
    .eq("status", "live")
    .in("host_id", [userId, ...friendIds])
    .gte("last_heartbeat_at", iso(now - HOST_SILENCE_MS))
    .order("started_at", { ascending: false })
    .limit(50);

  if (error) {
    if (isMissingLiveTable(error)) return notReady;
    throw new Error(`Failed to load lives: ${error.message}`);
  }

  const rows = (data ?? []) as LiveRow[];
  if (rows.length === 0) return { ready: true, mine: null, friends: [] };

  const [hosts, viewers] = await Promise.all([
    loadHostProfiles(
      supabase,
      [...new Set(rows.map((row) => row.host_id))],
    ),
    supabase
      .from("live_viewers")
      .select("live_id")
      .in(
        "live_id",
        rows.map((row) => row.id),
      )
      .gte("last_seen_at", iso(now - VIEWER_WINDOW_MS)),
  ]);

  if (viewers.error) throw new Error(`Failed to count live viewers: ${viewers.error.message}`);

  const counts = new Map<string, number>();
  for (const { live_id } of (viewers.data ?? []) as { live_id: string }[]) {
    counts.set(live_id, (counts.get(live_id) ?? 0) + 1);
  }

  const lives = rows.flatMap((row) => {
    const host = hosts.get(row.host_id);
    return host ? [toApiLive(row, host, counts.get(row.id) ?? 0)] : [];
  });

  return {
    ready: true,
    mine: lives.find((live) => live.host.id === userId) ?? null,
    friends: lives.filter((live) => live.host.id !== userId),
  };
}
