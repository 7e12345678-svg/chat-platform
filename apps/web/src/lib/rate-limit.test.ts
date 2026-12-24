import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/rate-limit-store", () => ({ hitSharedRateLimit: vi.fn() }));

import { hitSharedRateLimit } from "@/lib/rate-limit-store";

import {
  checkRateLimit,
  checkSharedRateLimit,
  rateLimitResponse,
  resetRateLimits,
  sharedRateLimitResponse,
} from "./rate-limit";

const sharedCounter = vi.mocked(hitSharedRateLimit);

beforeEach(resetRateLimits);

describe("checkRateLimit", () => {
  it("allows up to the limit, then asks to wait", () => {
    const now = 1_000_000;

    for (let i = 0; i < 5; i += 1) {
      expect(checkRateLimit("password", "u1", now + i)).toBe(0);
    }

    expect(checkRateLimit("password", "u1", now + 10)).toBeGreaterThan(0);
  });

  it("counts each user separately", () => {
    for (let i = 0; i < 5; i += 1) {
      checkRateLimit("password", "u1", 1000);
    }

    expect(checkRateLimit("password", "u2", 1000)).toBe(0);
  });

  it("allows again once the window has passed", () => {
    for (let i = 0; i < 5; i += 1) {
      checkRateLimit("password", "u1", 0);
    }

    expect(checkRateLimit("password", "u1", 15 * 60_000 + 1)).toBe(0);
  });

  it("returns a 429 response with Retry-After", async () => {
    for (let i = 0; i < 30; i += 1) {
      expect(rateLimitResponse("sendMessage", "u1")).toBeNull();
    }

    const response = rateLimitResponse("sendMessage", "u1");

    expect(response?.status).toBe(429);
    expect(response?.headers.get("Retry-After")).toBeTruthy();
    expect((await response!.json()).message).toMatch(/Too many requests/);
  });
});

describe("checkSharedRateLimit", () => {
  beforeEach(() => {
    sharedCounter.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks the shared counter with the rule's limit and window", async () => {
    sharedCounter.mockResolvedValue(0);

    expect(await checkSharedRateLimit("phoneCode", "+85512345678")).toBe(0);
    expect(sharedCounter).toHaveBeenCalledWith("phoneCode:+85512345678", 5, 60 * 60_000);
  });

  it("refuses when the shared counter is full, though this server has seen nothing", async () => {
    sharedCounter.mockResolvedValue(1200);

    expect(await checkSharedRateLimit("phoneCode", "+85512345678")).toBe(1200);
  });

  it("refuses from memory, without asking the database, once this server alone is over the limit", async () => {
    sharedCounter.mockResolvedValue(0);

    for (let i = 0; i < 10; i += 1) {
      expect(await checkSharedRateLimit("mfa", "u1")).toBe(0);
    }

    sharedCounter.mockClear();

    expect(await checkSharedRateLimit("mfa", "u1")).toBeGreaterThan(0);
    expect(sharedCounter).not.toHaveBeenCalled();
  });

  it("keeps to the wait it gave: trying too early neither lengthens it nor asks the database again", async () => {
    vi.useFakeTimers();
    const freeAt = Date.now() + 20 * 60_000;
    // The five codes of this hour went out through other servers.
    sharedCounter.mockImplementation(async () => Math.max(0, Math.ceil((freeAt - Date.now()) / 1000)));

    for (let minute = 0; minute < 10; minute += 1) {
      expect(await checkSharedRateLimit("resetCode", "dara@example.com")).toBe((20 - minute) * 60);
      vi.advanceTimersByTime(60_000);
    }

    expect(sharedCounter).toHaveBeenCalledTimes(1);

    vi.setSystemTime(freeAt);
    expect(await checkSharedRateLimit("resetCode", "dara@example.com")).toBe(0);
  });

  it("falls back to this server's memory when the counter can't answer", async () => {
    sharedCounter.mockResolvedValue(null);

    for (let i = 0; i < 5; i += 1) {
      expect(await checkSharedRateLimit("password", "u1")).toBe(0);
    }

    expect(await checkSharedRateLimit("password", "u1")).toBeGreaterThan(0);
  });

  it("answers 429 with Retry-After, or null when the request may go ahead", async () => {
    sharedCounter.mockResolvedValue(30);

    const response = await sharedRateLimitResponse("mfa", "u1");

    expect(response?.status).toBe(429);
    expect(response?.headers.get("Retry-After")).toBe("30");
    expect((await response?.json()).message).toMatch(/Try again in 30 seconds/);

    sharedCounter.mockResolvedValue(0);
    expect(await sharedRateLimitResponse("mfa", "u2")).toBeNull();
  });
});
