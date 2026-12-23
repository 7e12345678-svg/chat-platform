import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { liveReady } from "@/lib/live/config";
import { HOST_SILENCE_MS, isMissingLiveTable, LIVE_SELECT, type LiveRow } from "@/lib/live/lives";
import { isUuid } from "@/lib/profiles/profile";
import { rateLimitResponse, type RateLimitName } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/* Small pieces every live route shares (server only). */

export const LIVE_NOT_READY = "Live isn't available yet.";
export const LIVE_ENDED = "This live has ended";
export const HOST_ONLY = "Only the host can do this";

export function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

export function jsonData(data: unknown, status = 200) {
  return NextResponse.json({ success: true, data }, { status });
}

/** The live behind a route's id: 404 unknown, 503 table missing. */
export async function loadLive(
  supabase: SupabaseClient,
  liveId: string,
): Promise<{ live: LiveRow; response?: undefined } | { live?: undefined; response: NextResponse }> {
  if (!isUuid(liveId)) return { response: jsonError("This live doesn't exist", 404) };

  const { data, error } = await supabase.from("lives").select(LIVE_SELECT).eq("id", liveId).maybeSingle();

  if (error) {
    if (isMissingLiveTable(error)) return { response: jsonError(LIVE_NOT_READY, 503) };
    console.error("Failed to load a live:", error);
    return { response: jsonError("Failed to load the live", 500) };
  }

  if (!data) return { response: jsonError("This live doesn't exist", 404) };

  return { live: data as LiveRow };
}

/** `{ audio, video }` mids from the host's offer. */
export function readMids(value: unknown): { audio: string; video: string } | null {
  const mids = value as { audio?: unknown; video?: unknown } | null;
  if (typeof mids?.audio !== "string" || typeof mids.video !== "string") return null;
  if (!mids.audio || !mids.video || mids.audio.length > 8 || mids.video.length > 8) return null;
  return { audio: mids.audio, video: mids.video };
}

/** The browser's SDP offer (Cloudflare reads it; capped for safety). */
export function readSdp(value: unknown): string | null {
  return typeof value === "string" && value.trim() && value.length <= 100_000 ? value : null;
}

/**
 * For live routes: sign-in (401), settings (503), an optional
 * rate limit (429) and the live (404). Returns it or the answer.
 */
export async function loadLiveForUser(
  params: Promise<{ liveId: string }>,
  { limit }: { limit?: RateLimitName } = {},
): Promise<
  | { live: LiveRow; supabase: SupabaseClient; userId: string; response?: undefined }
  | { live?: undefined; response: NextResponse }
> {
  const user = await requireUser();
  if (!user) return { response: jsonError("Authentication required", 401) };
  if (!liveReady()) return { response: jsonError(LIVE_NOT_READY, 503) };

  const limited = limit ? rateLimitResponse(limit, user.id) : null;
  if (limited) return { response: limited };

  const { liveId } = await params;
  const supabase = createSupabaseAdminClient();
  const found = await loadLive(supabase, liveId);
  if (found.response) return found;

  return { live: found.live, supabase, userId: user.id };
}

/** Like loadLiveForUser, for the host only (403 for anyone else). */
export async function loadHostLive(
  params: Promise<{ liveId: string }>,
  options: { limit?: RateLimitName } = {},
): ReturnType<typeof loadLiveForUser> {
  const found = await loadLiveForUser(params, options);
  if (found.response) return found;
  if (found.live.host_id !== found.userId) return { response: jsonError(HOST_ONLY, 403) };
  return found;
}

/** A live whose host went silent has ended: end it now. */
export function hostIsGone(live: LiveRow, now = Date.now()): boolean {
  return live.status === "live" && now - Date.parse(live.last_heartbeat_at) >= HOST_SILENCE_MS;
}
