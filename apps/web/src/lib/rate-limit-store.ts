import { createHash } from "node:crypto";

import { createSupabaseAdminClient } from "@/lib/supabase/server";

/* ============================================================
 * SHARED RATE-LIMIT COUNTER (database)
 *
 * The counter every server shares: public.hit_rate_limit
 * (migration 20270105000000_shared_rate_limits.sql). Used by
 * checkSharedRateLimit in rate-limit.ts.
 *
 * - Keys are hashed, so no phone number or IP address reaches
 *   the database.
 * - A slow or missing counter never blocks people: after 2
 *   seconds, on an error, or before the migration is run, the
 *   answer is null and the caller relies on its own memory.
 * ============================================================ */

/** How long a request may wait for the shared counter. */
export const SHARED_LIMIT_TIMEOUT_MS = 2_000;

/** Repeat the "counter unavailable" log at most this often. */
const WARN_EVERY_MS = 10 * 60_000;

let lastWarning = 0;

function warn(reason: string) {
  const now = Date.now();

  if (now - lastWarning < WARN_EVERY_MS) {
    return;
  }

  lastWarning = now;
  console.warn(`Shared rate limit unavailable, using this server's memory only: ${reason}`);
}

/** The stored form of a key: SHA-256, hex. */
export function sharedKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/**
 * Record one request in the shared counter.
 *
 * 0 = allowed (and counted), a number = seconds to wait,
 * null = the counter couldn't answer.
 */
export async function hitSharedRateLimit(key: string, limit: number, windowMs: number): Promise<number | null> {
  try {
    const { data, error } = await createSupabaseAdminClient()
      .rpc("hit_rate_limit", {
        p_key: sharedKey(key),
        p_limit: limit,
        p_window_seconds: Math.ceil(windowMs / 1000),
      })
      .abortSignal(AbortSignal.timeout(SHARED_LIMIT_TIMEOUT_MS));

    if (error) {
      warn(error.message);
      return null;
    }

    if (typeof data !== "number" || !Number.isFinite(data) || data < 0) {
      warn("unexpected answer");
      return null;
    }

    return Math.ceil(data);
  } catch (cause) {
    warn(cause instanceof Error ? cause.message : String(cause));
    return null;
  }
}

/** For tests. */
export function resetSharedRateLimitWarnings() {
  lastWarning = 0;
}
