// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { resetFakeSharedRateLimit } from "@/test/fakeSharedRateLimit";

const auth = vi.hoisted(() => ({ signInWithOtp: vi.fn(), verifyOtp: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ auth }) }));
vi.mock("@/lib/rate-limit-store", async () => ({
  hitSharedRateLimit: (await import("@/test/fakeSharedRateLimit")).fakeHitSharedRateLimit,
}));

import { POST } from "./route";

const send = (body: unknown, ip = "1.1.1.1") =>
  POST(
    new Request("http://localhost:3000/api/auth/phone", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  resetFakeSharedRateLimit();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  auth.signInWithOtp.mockResolvedValue({ error: null });
  auth.verifyOtp.mockResolvedValue({ data: { user: { id: "u1", factors: [] } }, error: null });
});

describe("POST /api/auth/phone", () => {
  it("texts a code to the normalized number", async () => {
    const response = await send({ action: "send", phone: "012 345 678" });

    expect(response.status).toBe(200);
    expect((await response.json()).data.phone).toBe("+85512345678");
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ phone: "+85512345678", options: { shouldCreateUser: true } });
  });

  it("rejects a bad number or code without calling Supabase", async () => {
    expect((await send({ action: "send", phone: "12" })).status).toBe(400);
    expect((await send({ action: "verify", phone: "012345678", code: "12ab" })).status).toBe(400);
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it("says when phone sign-in is turned off", async () => {
    auth.signInWithOtp.mockResolvedValue({ error: { code: "phone_provider_disabled", message: "x" } });

    expect((await send({ action: "send", phone: "012345678" })).status).toBe(503);
  });

  it("limits codes per number and per network", async () => {
    for (let i = 0; i < 5; i += 1) await send({ action: "send", phone: "012345678" }, `2.2.2.${i}`);
    expect((await send({ action: "send", phone: "012345678" }, "2.2.2.9")).status).toBe(429);

    for (let i = 0; i < 10; i += 1) await send({ action: "send", phone: `01234500${i}` }, "3.3.3.3");
    expect((await send({ action: "send", phone: "012345999" }, "3.3.3.3")).status).toBe(429);
  });

  it("keeps the SMS limits when requests land on other servers", async () => {
    for (let i = 0; i < 5; i += 1) await send({ action: "send", phone: "012345678" }, `4.4.4.${i}`);

    resetRateLimits(); // the next request reaches a fresh server
    expect((await send({ action: "send", phone: "012345678" }, "4.4.4.9")).status).toBe(429);

    for (let i = 0; i < 10; i += 1) await send({ action: "send", phone: `01234510${i}` }, "5.5.5.5");

    resetRateLimits();
    expect((await send({ action: "send", phone: "012345199" }, "5.5.5.5")).status).toBe(429);
    expect(auth.signInWithOtp).toHaveBeenCalledTimes(15);
  });

  it("keeps code guesses limited when they land on other servers", async () => {
    const body = { action: "verify", phone: "+85512345678", code: "123456" };
    auth.verifyOtp.mockResolvedValue({ data: { user: null }, error: { message: "Token has expired or is invalid" } });

    for (let i = 0; i < 10; i += 1) await send(body);

    resetRateLimits();
    expect((await send(body)).status).toBe(429);
    expect(auth.verifyOtp).toHaveBeenCalledTimes(10);
  });

  it("signs in with the code, and asks for 2FA when it is on", async () => {
    const body = { action: "verify", phone: "+85512345678", code: "123456" };

    expect((await (await send(body)).json()).data.mfaRequired).toBe(false);
    expect(auth.verifyOtp).toHaveBeenCalledWith({ phone: "+85512345678", token: "123456", type: "sms" });

    auth.verifyOtp.mockResolvedValue({ data: { user: { id: "u1", factors: [{ status: "verified" }] } }, error: null });
    expect((await (await send(body)).json()).data.mfaRequired).toBe(true);
  });

  it("returns 401 for a wrong code", async () => {
    auth.verifyOtp.mockResolvedValue({ data: { user: null }, error: { message: "expired" } });

    expect((await send({ action: "verify", phone: "012345678", code: "000000" })).status).toBe(401);
  });
});
