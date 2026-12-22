// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { resetFakeSharedRateLimit } from "@/test/fakeSharedRateLimit";

const mockServerClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: mockServerClient }));
vi.mock("@/lib/rate-limit-store", async () => ({
  hitSharedRateLimit: (await import("@/test/fakeSharedRateLimit")).fakeHitSharedRateLimit,
}));

import { POST as LOGIN } from "../login/route";
import { GET, POST } from "./route";

const VERIFIED = [{ id: "f-verified", status: "verified", factor_type: "totp" }];

function useAuth(options: { factors?: unknown[]; aal?: string; codeOk?: boolean } = {}) {
  const mfa = {
    listFactors: vi.fn(async () => ({ data: { all: [{ id: "f-old", status: "unverified" }] }, error: null })),
    unenroll: vi.fn(async () => ({ data: {}, error: null })),
    enroll: vi.fn(async () => ({
      data: { id: "f-new", totp: { qr_code: "data:image/svg+xml;utf-8,<svg/>", secret: "ABC123", uri: "otpauth://x" } },
      error: null,
    })),
    challengeAndVerify: vi.fn(async () =>
      options.codeOk === false ? { data: null, error: { message: "Invalid TOTP code entered" } } : { data: {}, error: null },
    ),
  };
  const user = { id: "u1", factors: options.factors ?? [] };
  const token = `x.${Buffer.from(JSON.stringify({ aal: options.aal ?? "aal1" })).toString("base64url")}.y`;

  mockServerClient.mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user }, error: null }),
      getSession: async () => ({ data: { session: { access_token: token } } }),
      signInWithPassword: async () => ({ data: { user, session: { access_token: token } }, error: null }),
      mfa,
    },
  });

  return mfa;
}

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/auth/mfa", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  resetFakeSharedRateLimit();
});

describe("/api/auth/mfa", () => {
  it("reports whether two-factor login is on", async () => {
    useAuth({ factors: VERIFIED, aal: "aal2" });
    expect((await (await GET()).json()).data).toEqual({ enabled: true, verified: true });
  });

  it("starts setup after clearing unfinished ones", async () => {
    const mfa = useAuth();
    const body = await (await post({ action: "enroll" })).json();

    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: "f-old" });
    expect(body.data).toEqual({ factorId: "f-new", qrCode: "data:image/svg+xml;utf-8,<svg/>", secret: "ABC123" });
  });

  it("confirms setup and verifies sign-in codes", async () => {
    const mfa = useAuth();
    expect((await post({ action: "confirm", factorId: "f-new", code: "123 456" })).status).toBe(200);
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: "f-new", code: "123456" });

    useAuth({ factors: VERIFIED, codeOk: false });
    expect((await post({ action: "verify", code: "000000" })).status).toBe(400);
    expect((await post({ action: "verify", code: "12" })).status).toBe(400);
  });

  it("needs a valid code to turn it off", async () => {
    const mfa = useAuth({ factors: VERIFIED, aal: "aal2" });
    expect((await post({ action: "disable", code: "654321" })).status).toBe(200);
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: "f-verified" });
  });

  it("limits code guesses", async () => {
    useAuth({ factors: VERIFIED, codeOk: false });
    for (let i = 0; i < 10; i += 1) await post({ action: "verify", code: "000000" });
    expect((await post({ action: "verify", code: "000000" })).status).toBe(429);
  });

  it("keeps limiting code guesses when they land on other servers", async () => {
    const mfa = useAuth({ factors: VERIFIED, codeOk: false });
    for (let i = 0; i < 10; i += 1) await post({ action: "verify", code: "000000" });

    resetRateLimits(); // the next guess reaches a fresh server
    expect((await post({ action: "verify", code: "000000" })).status).toBe(429);
    expect(mfa.challengeAndVerify).toHaveBeenCalledTimes(10);
  });
});

describe("POST /api/auth/login with two-factor login", () => {
  it("asks for a code instead of returning the session", async () => {
    useAuth({ factors: VERIFIED });

    const response = await LOGIN(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: "a@example.com", password: "password123" }),
      }),
    );

    expect(await response.json()).toEqual({ success: true, data: { mfaRequired: true } });
  });
});
