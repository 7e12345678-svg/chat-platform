import type { Profile } from "@/lib/profiles/profile";

/* ============================================================
 * Live video: values and shapes shared by the browser and the
 * server. Nothing here talks to Cloudflare.
 * ============================================================ */

/** `/?live=<id>` opens a friend's live (from a notification). */
export const LIVE_PARAM = "live";

/** Track names the host publishes and viewers pull. */
export const LIVE_TRACKS = { audio: "audio", video: "video" } as const;

/** A live stops by itself after an hour… */
export const LIVE_MAX_MS = 3_600_000;
/** …with a warning 5 minutes before. */
export const LIVE_WARN_MS = 3_300_000;
/**
 * The server forces the end this long after the hour, so the
 * host's app (which ends it at the hour) can save its last part.
 */
export const LIVE_GRACE_MS = 120_000;
/** The host's app says "still here" this often. */
export const LIVE_HEARTBEAT_MS = 15_000;
/** A host silent this long has left: the live ends. */
export const HOST_SILENCE_MS = 60_000;
/** A viewer counts while seen this recently (as group calls). */
export const VIEWER_WINDOW_MS = 45_000;
export const MAX_LIVE_VIEWERS = 200;
export const MAX_LIVE_TITLE = 100;
export const MAX_LIVE_COMMENT = 300;
/** Recording parts uploaded to R2 (the last one smaller). */
export const RECORDING_PART_BYTES = 8 * 1024 * 1024;
/** 1.6 GiB: far more than an hour at 1 Mbit/s (about 60 parts). */
export const MAX_RECORDING_PARTS = 200;
export const RECORDING_KEEP_DAYS = 30;

export interface ApiLive {
  id: string;
  host: Profile;
  title: string | null;
  status: "live" | "ended";
  startedAt: string;
  endedAt: string | null;
  viewerCount: number;
}

/** GET /api/lives: `ready` is false until the owner set Live up. */
export interface LiveFeed {
  ready: boolean;
  mine: ApiLive | null;
  friends: ApiLive[];
}

export interface ApiLiveComment {
  id: string;
  liveId: string;
  userId: string;
  authorName: string | null;
  kind: "comment" | "heart" | "ended";
  text: string | null;
  createdAt: string;
}

/** A saved live on a profile. */
export interface ApiLiveRecording {
  id: string;
  title: string | null;
  startedAt: string;
  durationMs: number;
  expiresAt: string;
  mime: string;
}
