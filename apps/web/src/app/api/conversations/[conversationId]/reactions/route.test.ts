import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, filterValue, type FakeResult } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockCreateSupabaseAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockCreateSupabaseAdminClient }));

import { GET } from "./route";

function setUp({
  membership = { data: { conversation_id: "team", role: "member" }, error: null },
  reactions = { data: [], error: null },
}: { membership?: FakeResult; reactions?: FakeResult } = {}) {
  const fake = createFakeSupabase((query) => {
    if (query.table === "conversation_members") return membership;
    if (query.table === "message_reactions") return reactions;
    throw new Error(`Unexpected table: ${query.table}`);
  });

  mockCreateSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
}

const get = () =>
  GET(new Request("http://localhost:3000/api/conversations/team/reactions"), {
    params: Promise.resolve({ conversationId: "team" }),
  });

const row = (message_id: string, emoji: string, user_id: string) => ({ message_id, emoji, user_id });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: "me", email: "test@example.com" });
});

describe("GET /api/conversations/[conversationId]/reactions", () => {
  it("returns 401 when signed out", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await get()).status).toBe(401);
  });

  it("gives nothing to someone who isn't a member", async () => {
    setUp({ membership: { data: null, error: null }, reactions: { data: [row("m1", "❤️", "dara")], error: null } });

    const response = await get();
    expect(response.status).toBe(403);
    expect(JSON.stringify(await response.json())).not.toContain("m1");
  });

  it("returns an empty object when nobody reacted", async () => {
    setUp();

    const response = await get();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: {} });
  });

  it("groups reactions by message and emoji, the emoji used first in front", async () => {
    // The newest come first from the database.
    setUp({
      reactions: {
        data: [row("m2", "🔥", "dara"), row("m1", "😂", "dara"), row("m1", "❤️", "dara"), row("m1", "❤️", "me")],
        error: null,
      },
    });

    expect((await (await get()).json()).data).toEqual({
      m1: [
        { emoji: "❤️", count: 2, reacted: true },
        { emoji: "😂", count: 1, reacted: false },
      ],
      m2: [{ emoji: "🔥", count: 1, reacted: false }],
    });
  });

  it("asks the database by conversation: a list of all message ids gets too long", async () => {
    const fake = setUp();
    await get();

    const queries = fake.calls.filter((query) => query.table !== "conversation_members");
    expect(queries).toHaveLength(1);
    expect(queries[0].columns).toContain("messages!inner(conversation_id)");
    expect(filterValue(queries[0], "eq", "messages.conversation_id")).toBe("team");
    expect(filterValue(queries[0], "order", "created_at")).toEqual({ ascending: false });
    expect(filterValue(queries[0], "limit", "")).toBe(1000);
  });

  it("returns 500 when the database fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    setUp({ reactions: { data: null, error: { message: "down" } } });

    expect((await get()).status).toBe(500);
    error.mockRestore();
  });
});
