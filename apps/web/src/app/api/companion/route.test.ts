// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { COMPANION_AVATAR, COMPANION_ID, COMPANION_NAME, COMPANION_USERNAME } from "@/lib/companion/shared";
import { GREETING } from "@/lib/companion/texts";
import { getDirectKey } from "@/lib/profiles/profile";
import { resetRateLimits } from "@/lib/rate-limit";
import { resetFakeSharedRateLimit } from "@/test/fakeSharedRateLimit";
import { createFakeSupabase, filterValue, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));
vi.mock("@/lib/rate-limit-store", async () => ({
  hitSharedRateLimit: (await import("@/test/fakeSharedRateLimit")).fakeHitSharedRateLimit,
}));

import { POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";

/** A small database that remembers the AI's account and my chat with it. */
function useDatabase({ account = false, chat = false, accountError = null as null | { message: string; code?: string } } = {}) {
  const state = { account, chat: chat ? "chat-1" : null, greetings: chat ? 1 : 0 };

  const fake = createFakeSupabase((query: FakeQuery) => {
    switch (query.table) {
      case "profiles":
        if (query.operation === "update") return { data: null, error: null };
        if (filterValue(query, "eq", "id") === COMPANION_ID) {
          return { data: state.account ? { id: COMPANION_ID } : null, error: null };
        }
        return {
          data: [{ id: COMPANION_ID, username: COMPANION_USERNAME, display_name: COMPANION_NAME, avatar_url: COMPANION_AVATAR }],
          error: null,
        };
      case "conversations":
        if (query.operation === "insert") {
          state.chat = (query.payload as { id: string }).id;
          return { data: null, error: null };
        }
        if (filterValue(query, "eq", "direct_key")) {
          return { data: state.chat ? { id: state.chat } : null, error: null };
        }
        return {
          data: [{ id: state.chat, name: COMPANION_NAME, fallback: "ម", online: false, kind: "direct", created_at: "2026-12-20T00:00:00Z", updated_at: "2026-12-20T00:00:00Z" }],
          error: null,
        };
      case "conversation_members":
        if (query.operation === "upsert") return { data: null, error: null };
        return {
          data: [ME, COMPANION_ID]
            .filter((id) => id !== filterValue(query, "neq", "user_id"))
            .map((id) => ({ conversation_id: state.chat, user_id: id })),
          error: null,
        };
      case "messages":
        if (query.operation === "insert") {
          state.greetings += 1;
          return { data: null, error: null };
        }
        return { data: state.greetings > 0 ? { id: "m1" } : null, error: null };
      default:
        return { data: [], error: null };
    }
  });

  const createUser = vi.fn(async () => {
    if (accountError) return { data: { user: null }, error: accountError };
    state.account = true;
    return { data: { user: { id: COMPANION_ID } }, error: null };
  });

  mockAdminClient.mockReturnValue({ ...fake.client, auth: { admin: { createUser } } });
  return { ...fake, createUser, state };
}

const start = (body: unknown) =>
  POST(new Request("http://x/api/companion", { method: "POST", body: JSON.stringify(body) }));

const inserted = (calls: FakeQuery[], table: string) =>
  calls.filter((call) => call.table === table && call.operation === "insert").map((call) => call.payload);

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  resetFakeSharedRateLimit();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  mockRequireUser.mockResolvedValue({ id: ME });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/companion", () => {
  it("needs a signed-in person", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await start({ adult: true })).status).toBe(401);
  });

  it("does nothing at all while there is no key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { calls, createUser } = useDatabase();

    const response = await start({ adult: true, language: "km" });

    expect(response.status).toBe(503);
    expect(calls).toHaveLength(0);
    expect(createUser).not.toHaveBeenCalled();
  });

  it("needs the person to say they are 18 or older", async () => {
    const { calls, createUser } = useDatabase();

    for (const body of [{}, { adult: false }, { adult: "true" }, null]) {
      expect((await start(body)).status).toBe(400);
    }

    expect(calls).toHaveLength(0);
    expect(createUser).not.toHaveBeenCalled();
  });

  it("makes the AI's account the first time, as an account nobody can sign in to", async () => {
    const { calls, createUser } = useDatabase();

    expect((await start({ adult: true, language: "km" })).status).toBe(201);

    expect(createUser).toHaveBeenCalledTimes(1);
    expect(createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        id: COMPANION_ID,
        user_metadata: { username: COMPANION_USERNAME, display_name: COMPANION_NAME },
      }),
    );
    expect(createUser.mock.calls[0]).not.toEqual([expect.objectContaining({ password: expect.anything() })]);

    const profile = calls.find((call) => call.table === "profiles" && call.operation === "update");
    expect(profile?.payload).toMatchObject({ display_name: COMPANION_NAME, avatar_url: COMPANION_AVATAR });
    expect(filterValue(profile!, "eq", "id")).toBe(COMPANION_ID);
  });

  it("keeps using that account for everybody", async () => {
    const { createUser } = useDatabase({ account: true });

    expect((await start({ adult: true, language: "en" })).status).toBe(201);
    expect(createUser).not.toHaveBeenCalled();
  });

  it("carries on when two people start at the same moment", async () => {
    const database = useDatabase();
    // The other request made the account between our look and our try.
    database.createUser.mockImplementationOnce(async () => {
      database.state.account = true;
      return { data: { user: null }, error: { message: "duplicate key", code: "unexpected_failure" } };
    });

    expect((await start({ adult: true, language: "en" })).status).toBe(201);
  });

  it("opens my own chat with it and says hello in my language", async () => {
    const { calls } = useDatabase({ account: true });

    const response = await start({ adult: true, language: "km" });
    const body = await response.json();

    expect(inserted(calls, "conversations")).toEqual([expect.objectContaining({ kind: "direct", direct_key: getDirectKey(ME, COMPANION_ID) })]);
    expect(inserted(calls, "messages")).toEqual([
      expect.objectContaining({ sender_id: COMPANION_ID, content: GREETING.km, status: "sent" }),
    ]);
    expect(body.data).toMatchObject({ name: COMPANION_NAME, kind: "direct", otherUser: { id: COMPANION_ID } });
  });

  it("says hello only once", async () => {
    const { calls } = useDatabase({ account: true, chat: true });

    expect((await start({ adult: true, language: "en" })).status).toBe(201);
    expect(inserted(calls, "conversations")).toEqual([]);
    expect(inserted(calls, "messages")).toEqual([]);
  });

  it("can't be started over and over to get more messages", async () => {
    useDatabase({ account: true });

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) statuses.push((await start({ adult: true, language: "en" })).status);

    expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
  });

  it("can't be started over and over by landing on other servers", async () => {
    useDatabase({ account: true });

    for (let attempt = 0; attempt < 5; attempt += 1) await start({ adult: true, language: "en" });

    resetRateLimits(); // the next request reaches a fresh server
    expect((await start({ adult: true, language: "en" })).status).toBe(429);
  });

  it("says so when the account can't be made", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { calls } = useDatabase({ accountError: { message: "down" } });

    expect((await start({ adult: true, language: "en" })).status).toBe(500);
    expect(inserted(calls, "conversations")).toEqual([]);
  });
});
