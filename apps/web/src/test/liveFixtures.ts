import { vi } from "vitest";

import type { LiveRow } from "@/lib/live/lives";
import { createFakeSupabase, filterValue, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

/* Shared rows and settings for the live video route tests. */

export const HOST = "11111111-1111-1111-1111-111111111111";
export const FRIEND = "22222222-2222-2222-2222-222222222222";
export const STRANGER = "33333333-3333-3333-3333-333333333333";
export const LIVE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

export function stubLiveEnv() {
  vi.stubEnv("CLOUDFLARE_REALTIME_APP_ID", "app-1");
  vi.stubEnv("CLOUDFLARE_REALTIME_APP_TOKEN", "sfu-secret");
  vi.stubEnv("R2_ACCOUNT_ID", "acct");
  vi.stubEnv("R2_ACCESS_KEY_ID", "key-id");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "r2-secret");
  vi.stubEnv("R2_LIVE_BUCKET", "lives-bucket");
}

export function liveRow(overrides: Partial<LiveRow> = {}, now = Date.now()): LiveRow {
  return {
    id: LIVE_ID,
    host_id: HOST,
    title: "Hello",
    status: "live",
    sfu_session_id: "s-host",
    started_at: new Date(now - 10 * 60_000).toISOString(),
    last_heartbeat_at: new Date(now - 5_000).toISOString(),
    ended_at: null,
    duration_ms: null,
    recording_status: "recording",
    recording_key: `lives/${HOST}/${LIVE_ID}.mp4`,
    recording_upload_id: "up-1",
    recording_mime: "video/mp4",
    recording_bytes: null,
    expires_at: null,
    ...overrides,
  };
}

export function profileRow(id: string, name: string) {
  return {
    id,
    username: name.toLowerCase(),
    display_name: name,
    avatar_url: null,
    last_seen_at: null,
    status_text: null,
    status_emoji: null,
    status_expires_at: null,
  };
}

/** The claim in endLive: `update({ status: "ended", … })`. */
export const isLiveClaim = (query: FakeQuery) =>
  query.table === "lives" && query.operation === "update" && (query.payload as { status?: string }).status === "ended";

/**
 * A database holding one live (or none): lookups return it, the
 * end claim succeeds while it's live, viewer counts are `viewers`.
 * `extra` answers first when it returns something.
 */
export function liveDatabase(
  live: LiveRow | null,
  { viewers = 0, extra }: { viewers?: number; extra?: (query: FakeQuery) => FakeResult | undefined } = {},
) {
  return createFakeSupabase((query): FakeResult => {
    const answer = extra?.(query);
    if (answer) return answer;

    if (query.table === "lives") {
      if (query.operation === "select") return { data: live, error: null };
      if (isLiveClaim(query)) {
        return { data: live?.status === "live" ? { ...live, ...(query.payload as object) } : null, error: null };
      }
      return { data: null, error: null };
    }
    if (query.table === "live_viewers") return { data: null, error: null, count: viewers };
    if (query.table === "profiles") {
      const profiles = [profileRow(HOST, "Dara"), profileRow(FRIEND, "Sok")];
      if (query.single) return { data: profiles.find((row) => row.id === filterValue(query, "eq", "id")) ?? null, error: null };
      return { data: profiles, error: null };
    }
    return { data: null, error: null };
  });
}
