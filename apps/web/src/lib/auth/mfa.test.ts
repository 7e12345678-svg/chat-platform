// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { decodeJwtPayload, hasVerifiedFactor, normalizeTotpCode, verifiedTotpFactorId } from "./mfa";
import { describeUserAgent, mapSessionRow } from "./sessions";

const mockServerClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: mockServerClient }));

import { forgetCheckedSessions, requireUser, resetCheckedSessions } from "./requireUser";

const jwt = (payload: Record<string, unknown>) =>
  `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;

const getUserCalls = vi.fn();

function useAuth(user: Record<string, unknown> | null, claims: Record<string, unknown> = {}) {
  const tokenClaims = user ? { sub: user.id, session_id: "s1", email: "me@example.com", ...claims } : null;

  mockServerClient.mockResolvedValue({
    auth: {
      getUser: async () => {
        getUserCalls();
        return { data: { user }, error: user ? null : { message: "no" } };
      },
      getSession: async () => ({ data: { session: { access_token: jwt(claims) } } }),
      getClaims: async () =>
        tokenClaims ? { data: { claims: tokenClaims }, error: null } : { data: null, error: { message: "no" } },
    },
  });
}

const VERIFIED = { factors: [{ id: "f1", status: "verified", factor_type: "totp" }] };

beforeEach(() => {
  vi.clearAllMocks();
  resetCheckedSessions();
});

describe("two-factor helpers", () => {
  it("reads factors, codes and token claims", () => {
    expect(hasVerifiedFactor({ factors: [] })).toBe(false);
    expect(hasVerifiedFactor({ factors: [{ status: "unverified" }] } as never)).toBe(false);
    expect(hasVerifiedFactor(VERIFIED as never)).toBe(true);
    expect(verifiedTotpFactorId(VERIFIED as never)).toBe("f1");

    expect(normalizeTotpCode("123 456")).toBe("123456");
    expect(normalizeTotpCode("12345")).toBeNull();
    expect(normalizeTotpCode("abcdef")).toBeNull();

    expect(decodeJwtPayload(jwt({ aal: "aal2", session_id: "s1" }))).toEqual({ aal: "aal2", session_id: "s1" });
    expect(decodeJwtPayload("garbage")).toBeNull();
  });
});

describe("requireUser", () => {
  it("lets users without two-factor login in", async () => {
    useAuth({ id: "u1", factors: [] }, { aal: "aal1" });
    expect(await requireUser()).toMatchObject({ id: "u1" });
  });

  it("blocks two-factor users until the code was entered", async () => {
    useAuth({ id: "u1", ...VERIFIED }, { aal: "aal1" });
    expect(await requireUser()).toBeNull();
    expect(await requireUser({ allowPendingMfa: true })).toMatchObject({ id: "u1" });

    useAuth({ id: "u1", ...VERIFIED }, { aal: "aal2" });
    expect(await requireUser()).toMatchObject({ id: "u1" });
  });

  it("returns null without a session", async () => {
    useAuth(null);
    expect(await requireUser()).toBeNull();
    expect(await requireUser({ fresh: true })).toBeNull();
  });

  it("checks the session with Supabase Auth once a minute, not on every call", async () => {
    useAuth({ id: "u1", factors: [] }, { aal: "aal1" });

    expect(await requireUser()).toEqual({ id: "u1", email: "me@example.com" });
    expect(await requireUser()).toEqual({ id: "u1", email: "me@example.com" });
    expect(getUserCalls).toHaveBeenCalledTimes(1);

    // fresh always asks Supabase Auth and returns the full user.
    expect(await requireUser({ fresh: true })).toMatchObject({ id: "u1", factors: [] });
    expect(getUserCalls).toHaveBeenCalledTimes(2);
  });

  it("notices a revoked session and new two-factor login after the cache is cleared", async () => {
    useAuth({ id: "u1", factors: [] }, { aal: "aal1" });
    expect(await requireUser()).not.toBeNull();

    // Two-factor turned on: the cached "no factor" check is dropped.
    useAuth({ id: "u1", ...VERIFIED }, { aal: "aal1" });
    forgetCheckedSessions("u1");
    expect(await requireUser()).toBeNull();

    // Session revoked: Supabase Auth refuses it on the next check.
    resetCheckedSessions();
    mockServerClient.mockResolvedValue({
      auth: {
        getClaims: async () => ({ data: { claims: { sub: "u1", session_id: "s1", aal: "aal2" } }, error: null }),
        getUser: async () => ({ data: { user: null }, error: { message: "session_not_found" } }),
      },
    });
    expect(await requireUser()).toBeNull();
  });
});

describe("sessions", () => {
  it("names devices", () => {
    expect(
      describeUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      ),
    ).toEqual({ browser: "Chrome", os: "macOS", icon: "💻" });
    expect(describeUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit Version/18.0 Mobile Safari/604.1")).toMatchObject({
      browser: "Safari",
      os: "iPhone",
    });
    expect(describeUserAgent(null)).toMatchObject({ os: "Unknown device" });
  });

  it("uses the latest activity time and marks this device", () => {
    const session = mapSessionRow(
      {
        id: "s1",
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-10T00:00:00Z",
        refreshed_at: "2026-12-19T08:00:00",
        user_agent: null,
        ip: "203.0.113.5/32",
        aal: "aal1",
      },
      "s1",
    );

    expect(session.current).toBe(true);
    expect(session.ip).toBe("203.0.113.5");
    expect(Date.parse(session.lastActiveAt)).toBeGreaterThan(Date.parse("2026-12-18T00:00:00Z"));
  });
});
