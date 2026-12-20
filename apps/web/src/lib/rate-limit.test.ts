import { beforeEach, describe, expect, it } from "vitest";

import { checkRateLimit, rateLimitResponse, resetRateLimits } from "./rate-limit";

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
