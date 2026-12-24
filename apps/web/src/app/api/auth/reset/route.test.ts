// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { resetFakeSharedRateLimit } from "@/test/fakeSharedRateLimit";

vi.mock("@/lib/rate-limit-store", async () => ({
  hitSharedRateLimit: (await import("@/test/fakeSharedRateLimit")).fakeHitSharedRateLimit,
}));

import { POST } from "./route";

/* The real Supabase library, talking to a stand-in for Supabase Auth. */

const EMAIL = "dara@example.com";
const USER = { id: "11111111-1111-4111-8111-111111111111", email: EMAIL, identities: [{ provider: "email" }], factors: [] };
const SAVE = `PUT /admin/users/${USER.id}`;

interface Asked {
  /** "POST /recover" */
  what: string;
  body: Record<string, unknown> | null;
  bearer: string | null;
}

let asked: Asked[];
let answers: Record<string, () => Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
/** How Supabase Auth says no. */
const refuse = (status: number, code: string, msg: string) => () =>
  new Response(JSON.stringify({ code, message: msg }), {
    status,
    headers: { "Content-Type": "application/json", "x-supabase-api-version": "2024-01-01" },
  });

const post = (body: unknown, ip = "1.1.1.1") =>
  POST(
    new Request("https://chat.test/api/auth/reset", {
      method: "POST",
      headers: { "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  );
const send = (email: unknown, ip?: string) => post({ action: "send", email }, ip);
const change = (other: Record<string, unknown> = {}) =>
  post({ action: "change", email: EMAIL, code: "123456", password: "a-new-password", ...other });
const message = async (response: Response) => (await response.json()).message;

beforeEach(() => {
  resetRateLimits();
  resetFakeSharedRateLimit();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
  vi.stubEnv("SUPABASE_SECRET_KEY", "secret-key");

  asked = [];
  answers = {
    "POST /recover": () => json({}),
    "POST /verify": () =>
      json({ access_token: "from.the.code", refresh_token: "r", token_type: "bearer", expires_in: 3600, user: USER }),
    [SAVE]: () => json(USER),
    "POST /logout?scope=global": () => new Response(null, { status: 204 }),
    "POST /logout?scope=local": () => new Response(null, { status: 204 }),
  };

  vi.stubGlobal("fetch", async (address: string, init: RequestInit = {}) => {
    const what = `${init.method ?? "GET"} ${String(address).replace("https://supabase.test/auth/v1", "")}`;
    const bearer = new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? null;
    asked.push({ what, body: typeof init.body === "string" ? JSON.parse(init.body) : null, bearer });
    return answers[what]?.() ?? json({ message: `unexpected: ${what}` }, 404);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a code for a forgotten password", () => {
  it("is emailed to the address as Supabase keeps it", async () => {
    const response = await send("  Dara@Example.com ");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ what: "POST /recover", body: { email: EMAIL } });
  });

  it("isn't an error when the last one is less than a minute old: that one still works", async () => {
    answers["POST /recover"] = refuse(
      429,
      "over_email_send_rate_limit",
      "For security purposes, you can only request this after 42 seconds.",
    );

    expect((await send(EMAIL)).status).toBe(200);
  });

  it.each([
    [500, "unexpected_failure", "Error sending recovery email"],
    [400, "email_address_not_authorized", `Email address "${EMAIL}" cannot be used as it is not authorized`],
    [429, "over_email_send_rate_limit", "email rate limit exceeded"],
  ])("says so when it can't be sent (%i %s), and logs why without the address", async (status, code, reason) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    answers["POST /recover"] = refuse(status, code, reason);

    const response = await send(EMAIL);

    expect(response.status).toBe(503);
    expect(await message(response)).toBe("The email couldn't be sent. Try again later.");
    expect(log.mock.calls.flat().join(" ")).toContain(reason.replace(EMAIL, "…"));
    expect(log.mock.calls.flat().join(" ")).not.toContain(EMAIL);
  });

  it.each(["", "dara", "dara@example", "a b@example.com", `${"x".repeat(250)}@example.com`, 7, undefined])(
    "isn't sent to %j",
    async (email) => {
      const response = await send(email);

      expect(response.status).toBe(400);
      expect(await message(response)).toBe("Enter a valid email");
      expect(asked).toEqual([]);
    },
  );

  it("is limited per address and per network, whichever server answers", async () => {
    for (let i = 0; i < 5; i += 1) await send(EMAIL, `2.2.2.${i}`);
    resetRateLimits(); // the next request reaches another server
    expect((await send(EMAIL.toUpperCase(), "2.2.2.9")).status).toBe(429);

    for (let i = 0; i < 10; i += 1) await send(`person${i}@example.com`, "3.3.3.3");
    resetRateLimits();
    expect((await send("someone@example.com", "3.3.3.3")).status).toBe(429);

    expect(asked).toHaveLength(15);
  });
});

describe("the new password", () => {
  it("is saved when the code is right, and every device is signed out", async () => {
    const response = await change();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(asked.map((request) => request.what)).toEqual(["POST /verify", SAVE, "POST /logout?scope=global"]);
    expect(asked[0].body).toMatchObject({ email: EMAIL, token: "123456", type: "recovery" });
    expect(asked[1]).toMatchObject({ body: { password: "a-new-password" }, bearer: "secret-key" });
    expect(asked[2].bearer).toBe("from.the.code");
  });

  it("doesn't sign anyone in: two-factor login still has to ask", async () => {
    const response = await change();
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("isn't saved when the code is wrong or too old", async () => {
    answers["POST /verify"] = refuse(403, "otp_expired", "Token has expired or is invalid");

    const response = await change();

    expect(response.status).toBe(401);
    expect(await message(response)).toBe("That code is wrong or has expired");
    expect(asked).toHaveLength(1);
  });

  it.each([
    ["short", "Password must be at least 8 characters"],
    ["x".repeat(73), "Password must be at most 72 characters"],
  ])("is checked before the code is used up: %s", async (password, why) => {
    const response = await change({ password });

    expect(response.status).toBe(400);
    expect(await message(response)).toBe(why);
    expect(asked).toEqual([]);
  });

  it("takes the code however it was typed; Supabase can make it 6 to 10 digits long", async () => {
    expect((await change({ code: " 123 456 " })).status).toBe(200);
    expect(asked[0].body).toMatchObject({ token: "123456" });
    expect((await change({ code: "1234567890" })).status).toBe(200);

    asked = [];

    for (const code of ["", "12345", "12345678901", "12345a", 123456, undefined]) {
      expect((await change({ code })).status, String(code)).toBe(400);
    }

    expect(asked).toEqual([]);
  });

  it("isn't given to an account that signs in with Google", async () => {
    answers["POST /verify"] = () =>
      json({
        access_token: "from.the.code", refresh_token: "r", token_type: "bearer", expires_in: 3600,
        user: { ...USER, identities: [{ provider: "google" }] },
      });

    const response = await change();

    expect(response.status).toBe(400);
    expect(await message(response)).toMatch(/signs in with Google/);
    // The other devices stay signed in: nothing changed.
    expect(asked.map((request) => request.what)).toEqual(["POST /verify", "POST /logout?scope=local"]);
  });

  it("says when it couldn't be saved, and leaves the other devices alone", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    answers[SAVE] = refuse(422, "weak_password", "Password is known to be weak");

    const response = await change();

    expect(response.status).toBe(500);
    expect(await message(response)).toBe("Couldn't save the new password. Ask for a new code and try a stronger one.");
    expect(asked.at(-1)!.what).toBe("POST /logout?scope=local");
  });

  it("can't be reached by guessing: ten tries an hour, whichever server answers", async () => {
    answers["POST /verify"] = refuse(403, "otp_expired", "Token has expired or is invalid");
    for (let i = 0; i < 10; i += 1) await change({ code: String(100000 + i) });

    resetRateLimits();
    expect((await change()).status).toBe(429);
    expect(asked).toHaveLength(10);
  });
});

it("refuses anything else", async () => {
  expect((await post(null)).status).toBe(400);
  expect((await post({ email: EMAIL })).status).toBe(400);
  expect((await post({ action: "other", email: EMAIL })).status).toBe(400);
  expect(asked).toEqual([]);
});
