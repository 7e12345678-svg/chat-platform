// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { decodeJwtPayload, hasVerifiedFactor, normalizeTotpCode, verifiedTotpFactorId } from "./mfa";
import { describeUserAgent, mapSessionRow } from "./sessions";

const mockServerClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: mockServerClient }));

import { requireUser } from "./requireUser";

const jwt = (payload: Record<string, unknown>) =>
  `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;

function useAuth(user: Record<string, unknown> | null, claims: Record<string, unknown> = {}) {
  mockServerClient.mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user }, error: user ? null : { message: "no" } }),
      getSession: async () => ({ data: { session: { access_token: jwt(claims) } } }),
    },
  });
}

const VERIFIED = { factors: [{ id: "f1", status: "verified", factor_type: "totp" }] };

beforeEach(() => vi.clearAllMocks());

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
