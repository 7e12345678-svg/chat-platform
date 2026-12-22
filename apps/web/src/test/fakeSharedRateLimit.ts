/* ============================================================
 * A stand-in for the database counter that every server shares
 * (rate-limit-store.ts), for route tests:
 *
 *   vi.mock("@/lib/rate-limit-store", async () => ({
 *     hitSharedRateLimit: (await import("@/test/fakeSharedRateLimit")).fakeHitSharedRateLimit,
 *   }));
 *
 * resetRateLimits() empties one server's memory, but not this
 * counter: calling it mid-test acts like a request landing on
 * a fresh server. Call resetFakeSharedRateLimit() between tests.
 * ============================================================ */

const hits = new Map<string, number[]>();

/** Same answers as the database function: 0, or seconds to wait. */
export async function fakeHitSharedRateLimit(key: string, limit: number, windowMs: number): Promise<number | null> {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((time) => now - time < windowMs);

  if (recent.length >= limit) {
    hits.set(key, recent);
    return Math.max(1, Math.ceil((windowMs - (now - recent[0])) / 1000));
  }

  recent.push(now);
  hits.set(key, recent);
  return 0;
}

export function resetFakeSharedRateLimit() {
  hits.clear();
}
