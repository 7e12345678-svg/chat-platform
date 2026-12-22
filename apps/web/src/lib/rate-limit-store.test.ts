// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, abortSignal } = vi.hoisted(() => {
  const abortSignal = vi.fn();
  const rpc = vi.fn(() => ({ abortSignal }));
  return { rpc, abortSignal };
});

vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: () => ({ rpc }) }));

import {
  hitSharedRateLimit,
  resetSharedRateLimitWarnings,
  SHARED_LIMIT_TIMEOUT_MS,
  sharedKey,
} from "./rate-limit-store";

let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  rpc.mockClear();
  abortSignal.mockReset();
  resetSharedRateLimitWarnings();
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warnSpy.mockRestore();
  vi.useRealTimers();
});

describe("hitSharedRateLimit", () => {
  it("asks the database counter with a hashed key, the limit and the window in seconds", async () => {
    abortSignal.mockResolvedValue({ data: 0, error: null });

    expect(await hitSharedRateLimit("phoneCode:+85512345678", 5, 60 * 60_000)).toBe(0);

    expect(rpc).toHaveBeenCalledWith("hit_rate_limit", {
      p_key: sharedKey("phoneCode:+85512345678"),
      p_limit: 5,
      p_window_seconds: 3600,
    });
    expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  });

  it("never sends a phone number or IP address in the clear", async () => {
    abortSignal.mockResolvedValue({ data: 0, error: null });

    await hitSharedRateLimit("phoneCodeIp:203.0.113.7", 10, 60_000);

    const sent = JSON.stringify(rpc.mock.calls);
    expect(sent).not.toContain("203.0.113.7");
    expect(sharedKey("phoneCodeIp:203.0.113.7")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns the seconds to wait when the limit is reached", async () => {
    abortSignal.mockResolvedValue({ data: 42, error: null });

    expect(await hitSharedRateLimit("mfa:u1", 10, 15 * 60_000)).toBe(42);
  });

  it("rounds a short window up to whole seconds", async () => {
    abortSignal.mockResolvedValue({ data: 0, error: null });

    await hitSharedRateLimit("k", 1, 1_500);

    expect(rpc).toHaveBeenCalledWith("hit_rate_limit", expect.objectContaining({ p_window_seconds: 2 }));
  });

  it.each([
    ["an error (e.g. migration not run yet)", () => abortSignal.mockResolvedValue({ data: null, error: { message: "function not found" } })],
    ["an odd answer", () => abortSignal.mockResolvedValue({ data: "soon", error: null })],
    ["a negative answer", () => abortSignal.mockResolvedValue({ data: -1, error: null })],
    ["a timeout or network failure", () => abortSignal.mockRejectedValue(new Error("The operation was aborted due to timeout"))],
  ])("answers null on %s, so the caller uses its own memory", async (_label, arrange) => {
    arrange();

    expect(await hitSharedRateLimit("k", 5, 60_000)).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(/^Shared rate limit unavailable/));
  });

  it("gives up after 2 seconds", () => {
    expect(SHARED_LIMIT_TIMEOUT_MS).toBe(2_000);
  });

  it("logs an outage once per 10 minutes, not on every request", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T00:00:00Z"));
    abortSignal.mockResolvedValue({ data: null, error: { message: "down" } });

    await hitSharedRateLimit("k", 5, 60_000);
    await hitSharedRateLimit("k", 5, 60_000);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date("2026-12-22T00:10:01Z"));
    await hitSharedRateLimit("k", 5, 60_000);
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });
});
