// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

const mockAdminClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { GET } from "./route";

function database(error: { message: string } | null = null) {
  const fake = createFakeSupabase(() => ({ data: error ? null : [], error }));
  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Each test starts long after the one before. */
const minuteLater = () => vi.setSystemTime(Date.now() + 60_000);

describe("GET /api/health", () => {
  it("says the app and its database answer, how fast, and from where", async () => {
    minuteLater();
    vi.stubEnv("VERCEL_REGION", "hnd1");
    database();
    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: { status: "ok", databaseMs: expect.any(Number), region: "hnd1" },
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 503 when the database doesn't, without saying why", async () => {
    minuteLater();
    minuteLater();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    database({ message: "password authentication failed for user postgres" });
    const response = await GET();
    const body = await response.text();

    expect(response.status).toBe(503);
    expect(JSON.parse(body)).toMatchObject({ success: false, message: "The database isn't answering" });
    expect(body).not.toContain("password");
  });

  it("asks the database at most once in ten seconds, however often it's called", async () => {
    minuteLater();
    minuteLater();
    minuteLater();
    const fake = database();
    await Promise.all([GET(), GET(), GET()]);
    await GET();
    expect(fake.calls).toHaveLength(1);

    vi.setSystemTime(Date.now() + 11_000);
    await GET();
    expect(fake.calls).toHaveLength(2);
  });
});
