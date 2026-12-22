import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFakeSupabase,
  filterValue,
  type FakeQuery,
  type FakeResult,
} from "@/test/fakeSupabase";

/* ============================================================
 * MOCKS
 * ============================================================ */

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
}));

import { COMPANION_ID } from "@/lib/companion/shared";

import { GET, POST } from "./route";

/* ============================================================
 * FIXTURES
 * ============================================================ */

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";

const daraProfile = {
  id: DARA,
  username: "dara",
  display_name: "Dara",
  avatar_url: null,
};

const directConversation = {
  id: "conversation-direct",
  name: "stored name",
  fallback: "S",
  online: false,
  kind: "direct",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-19T10:00:00Z",
};

function useDatabase(respond: (query: FakeQuery) => FakeResult) {
  const fake = createFakeSupabase(respond);
  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

function postRequest(body: unknown) {
  return new Request("http://localhost:3000/api/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME, email: "me@example.com" });
});

/* ============================================================
 * GET
 * ============================================================ */

describe("GET /api/conversations", () => {
  it("returns 401 when not authenticated", async () => {
    mockRequireUser.mockResolvedValueOnce(null);

    const response = await GET();

    expect(response.status).toBe(401);
    expect((await response.json()).message).toBe("Authentication required");
  });

  it("returns an empty list and skips the conversations query when the user has no memberships", async () => {
    const fake = useDatabase(() => ({ data: [], error: null }));

    const response = await GET();
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.data).toEqual([]);
    expect(fake.calls.map((call) => call.table)).toEqual([
      "conversation_members",
    ]);
  });

  it("returns only the user's conversations, named after the other person", async () => {
    const fake = useDatabase((query) => {
      if (query.table === "conversation_members" && filterValue(query, "eq", "user_id") === ME) {
        return { data: [{ conversation_id: "conversation-direct" }], error: null };
      }

      if (query.table === "conversation_members") {
        return {
          data: [{ conversation_id: "conversation-direct", user_id: DARA }],
          error: null,
        };
      }

      if (query.table === "conversations") {
        return { data: [directConversation], error: null };
      }

      if (query.table === "profiles") {
        return { data: [daraProfile], error: null };
      }

      return { data: null, error: { message: "unexpected query" } };
    });

    const response = await GET();
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.data).toEqual([
      {
        id: "conversation-direct",
        name: "Dara",
        fallback: "D",
        online: false,
        kind: "direct",
        otherUser: {
          id: DARA,
          username: "dara",
          displayName: "Dara",
          avatarUrl: null,
          lastSeenAt: null,
        },
        memberCount: 2,
        unreadCount: 0,
        unreadMentions: 0,
        lastMessage: null,
        updatedAt: "2026-12-19T10:00:00Z",
        settings: { mutedUntil: null, archivedAt: null, pinnedAt: null, folderId: null },
        theme: null,
      },
    ]);

    const conversationsQuery = fake.calls.find((call) => call.table === "conversations")!;
    expect(filterValue(conversationsQuery, "in", "id")).toEqual(["conversation-direct"]);
  });

  describe("chat themes", () => {
    const respond = (themes: FakeResult) => (query: FakeQuery): FakeResult => {
      if (query.table === "conversation_members" && filterValue(query, "eq", "user_id") === ME) {
        return { data: [{ conversation_id: "conversation-direct" }], error: null };
      }
      if (query.table === "conversation_members") {
        return { data: [{ conversation_id: "conversation-direct", user_id: DARA }], error: null };
      }
      if (query.table === "conversations" && query.columns?.includes("theme")) {
        return themes;
      }
      if (query.table === "conversations") {
        return { data: [directConversation], error: null };
      }
      if (query.table === "profiles") {
        return { data: [daraProfile], error: null };
      }
      return { data: [], error: null };
    };

    it("shows each chat's theme", async () => {
      useDatabase(
        respond({
          data: [{ id: "conversation-direct", theme: "forest", theme_accent: null, theme_background_path: null }],
          error: null,
        }),
      );

      const result = await (await GET()).json();

      expect(result.data[0].theme).toEqual({ id: "forest", accent: null, backgroundUrl: null });
    });

    it("still loads the chats before the themes migration has run", async () => {
      useDatabase(respond({ data: null, error: { code: "42703", message: "column conversations.theme does not exist" } }));

      const response = await GET();
      const result = await response.json();

      expect(response.status).toBe(200);
      expect(result.data[0]).toMatchObject({ id: "conversation-direct", theme: null });
    });
  });

  it("doesn't load the profiles of everybody in my groups", async () => {
    const SOK = "33333333-3333-4333-8333-333333333333";
    const group = { ...directConversation, id: "conversation-group", name: "Team", fallback: "T", kind: "group" };
    const fake = useDatabase((query) => {
      if (query.table === "conversation_members" && filterValue(query, "eq", "user_id") === ME) {
        return { data: [{ conversation_id: "conversation-direct" }, { conversation_id: "conversation-group" }], error: null };
      }

      if (query.table === "conversation_members") {
        return {
          data: [
            { conversation_id: "conversation-direct", user_id: DARA },
            { conversation_id: "conversation-group", user_id: DARA },
            { conversation_id: "conversation-group", user_id: SOK },
          ],
          error: null,
        };
      }

      if (query.table === "conversations") return { data: [directConversation, group], error: null };
      if (query.table === "profiles") return { data: [daraProfile], error: null };
      return { data: null, error: { message: "unexpected query" } };
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const { data } = await (await GET()).json();
    expect(data.map((item: { name: string; memberCount: number }) => [item.name, item.memberCount])).toEqual([["Dara", 2], ["Team", 3]]);

    const profiles = fake.calls.find((call) => call.table === "profiles")!;
    expect(filterValue(profiles, "in", "id")).toEqual([DARA]);
    vi.restoreAllMocks();
  });

  it("says whether the AI can answer", async () => {
    useDatabase(() => ({ data: [], error: null }));

    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect((await (await GET()).json()).companionReady).toBe(false);

    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    expect((await (await GET()).json()).companionReady).toBe(true);

    vi.unstubAllEnvs();
  });

  it("returns 500 when the database fails", async () => {
    useDatabase(() => ({ data: null, error: { message: "boom" } }));

    const response = await GET();

    expect(response.status).toBe(500);
  });
});

/* ============================================================
 * POST
 * ============================================================ */

describe("GET /api/conversations (unread + last message)", () => {
  it("adds unread counts and a preview of the newest message", async () => {
    useDatabase((query) => {
      if (query.table === "rpc:get_conversation_overview") {
        expect(query.payload).toEqual({ p_user_id: ME });
        return {
          data: [
            {
              conversation_id: "conversation-direct",
              unread_count: 3,
              last_message_id: "m9",
              last_message_content: null,
              last_message_sender_id: DARA,
              last_message_at: "2026-12-21T09:00:00Z",
              last_message_has_image: false,
              last_message_file_name: "report.pdf",
              last_message_deleted: false,
              unread_mentions: 2,
            },
          ],
          error: null,
        };
      }

      if (query.table === "conversation_members" && filterValue(query, "eq", "user_id") === ME) {
        return { data: [{ conversation_id: "conversation-direct" }], error: null };
      }

      if (query.table === "conversation_members") {
        return { data: [{ conversation_id: "conversation-direct", user_id: DARA }], error: null };
      }

      if (query.table === "conversations") {
        return { data: [directConversation], error: null };
      }

      return { data: [daraProfile], error: null };
    });

    const result = await (await GET()).json();

    expect(result.data[0]).toMatchObject({
      unreadCount: 3,
      unreadMentions: 2,
      lastMessage: {
        id: "m9",
        text: "📎 report.pdf",
        senderId: DARA,
        isMine: false,
        createdAt: "2026-12-21T09:00:00Z",
      },
    });
  });

  it("still returns the list when the overview function fails", async () => {
    useDatabase((query) => {
      if (query.table === "rpc:get_conversation_overview") {
        return { data: null, error: { message: "function does not exist" } };
      }

      if (query.table === "conversation_members" && filterValue(query, "eq", "user_id") === ME) {
        return { data: [{ conversation_id: "conversation-direct" }], error: null };
      }

      if (query.table === "conversation_members") {
        return { data: [], error: null };
      }

      if (query.table === "conversations") {
        return { data: [directConversation], error: null };
      }

      return { data: [], error: null };
    });

    const response = await GET();
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.data[0]).toMatchObject({ unreadCount: 0, lastMessage: null });
  });
});

describe("POST /api/conversations", () => {
  it("returns 401 when not authenticated", async () => {
    mockRequireUser.mockResolvedValueOnce(null);

    const response = await POST(postRequest({ userId: DARA }));

    expect(response.status).toBe(401);
  });

  it("rejects a missing or invalid userId", async () => {
    useDatabase(() => ({ data: null, error: null }));

    const response = await POST(postRequest({ userId: "not-a-uuid" }));

    expect(response.status).toBe(400);
  });

  it("rejects starting a conversation with yourself", async () => {
    useDatabase(() => ({ data: null, error: null }));

    const response = await POST(postRequest({ userId: ME }));

    expect(response.status).toBe(400);
  });

  it("doesn't open a chat with the AI without its introduction", async () => {
    const fake = useDatabase(() => ({ data: null, error: null }));

    const response = await POST(postRequest({ userId: COMPANION_ID }));

    expect(response.status).toBe(403);
    expect(fake.calls).toHaveLength(0);
  });

  it("returns 404 when the other user does not exist", async () => {
    useDatabase(() => ({ data: null, error: null }));

    const response = await POST(postRequest({ userId: DARA }));

    expect(response.status).toBe(404);
  });

  it("refuses when the other person blocked me", async () => {
    const fake = useDatabase((query) => {
      if (query.table === "profiles" && query.single) {
        return { data: { id: DARA, display_name: "Dara" }, error: null };
      }

      if (query.table === "blocks") {
        return { data: [{ blocker_id: DARA, blocked_id: ME }], error: null };
      }

      return { data: null, error: null };
    });

    const response = await POST(postRequest({ userId: DARA }));

    expect(response.status).toBe(403);
    expect(fake.calls.some((call) => call.operation === "insert")).toBe(false);
  });

  it("refuses non-friends when the other person only accepts friends", async () => {
    const fake = useDatabase((query) => {
      if (query.table === "profiles" && query.single) {
        return {
          data: { id: DARA, display_name: "Dara", message_privacy: "friends" },
          error: null,
        };
      }

      if (query.table === "blocks") {
        return { data: [], error: null };
      }

      // friend_requests: no accepted friendship.
      return { data: null, error: null };
    });

    const response = await POST(postRequest({ userId: DARA }));

    expect(response.status).toBe(403);
    expect((await response.json()).message).toMatch(/friend/i);
    expect(fake.calls.some((call) => call.operation === "insert")).toBe(false);
  });

  it("creates a direct conversation and adds both members", async () => {
    let created = false;

    const fake = useDatabase((query) => {
      if (query.table === "profiles" && query.single) {
        return { data: { id: DARA, display_name: "Dara" }, error: null };
      }

      if (query.table === "conversations" && query.operation === "insert") {
        created = true;
        return { data: null, error: null };
      }

      if (query.table === "conversations" && query.single) {
        // Lookup by direct_key: nothing yet.
        return { data: null, error: null };
      }

      if (query.table === "conversation_members" && query.operation === "upsert") {
        return { data: null, error: null };
      }

      // loadConversationSummaries
      if (query.table === "conversation_members" && filterValue(query, "eq", "user_id") === ME) {
        const id = (query.filters.find(([m, c]) => m === "in" && c === "conversation_id")?.[2] as string[])[0];
        return { data: [{ conversation_id: id }], error: null };
      }

      if (query.table === "conversation_members") {
        return { data: [], error: null };
      }

      if (query.table === "conversations") {
        const [id] = filterValue(query, "in", "id") as string[];
        return { data: [{ ...directConversation, id }], error: null };
      }

      return { data: [], error: null };
    });

    const response = await POST(postRequest({ userId: DARA }));
    const result = await response.json();

    expect(response.status).toBe(201);
    expect(created).toBe(true);
    expect(result.data.kind).toBe("direct");

    const insert = fake.calls.find(
      (call) => call.table === "conversations" && call.operation === "insert",
    )!;
    expect(insert.payload).toMatchObject({
      kind: "direct",
      direct_key: [ME, DARA].sort().join(":"),
    });

    const upsert = fake.calls.find((call) => call.operation === "upsert")!;
    expect(upsert.payload).toEqual([
      { conversation_id: result.data.id, user_id: ME },
      { conversation_id: result.data.id, user_id: DARA },
    ]);
  });

  it("reuses the existing direct conversation", async () => {
    const fake = useDatabase((query) => {
      if (query.table === "profiles" && query.single) {
        return { data: { id: DARA, display_name: "Dara" }, error: null };
      }

      if (query.table === "conversations" && query.single) {
        return { data: { id: "conversation-direct" }, error: null };
      }

      if (query.table === "conversation_members" && query.operation === "upsert") {
        return { data: null, error: null };
      }

      if (query.table === "conversation_members" && filterValue(query, "eq", "user_id") === ME) {
        return { data: [{ conversation_id: "conversation-direct" }], error: null };
      }

      if (query.table === "conversation_members") {
        return { data: [{ conversation_id: "conversation-direct", user_id: DARA }], error: null };
      }

      if (query.table === "conversations") {
        return { data: [directConversation], error: null };
      }

      if (query.table === "profiles") {
        return { data: [daraProfile], error: null };
      }

      return { data: [], error: null };
    });

    const response = await POST(postRequest({ userId: DARA }));
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.data.id).toBe("conversation-direct");
    expect(result.data.name).toBe("Dara");
    expect(
      fake.calls.some((call) => call.table === "conversations" && call.operation === "insert"),
    ).toBe(false);
  });
});

/* ============================================================
 * POST (group)
 * ============================================================ */

describe("POST /api/conversations (group)", () => {
  const SOKHA = "33333333-3333-4333-8333-333333333333";

  function useGroupDatabase({ existingProfiles }: { existingProfiles: string[] }) {
    return useDatabase((query) => {
      if (query.table === "profiles" && query.columns === "id") {
        return {
          data: existingProfiles.map((id) => ({ id })),
          error: null,
        };
      }

      if (query.operation === "insert") {
        return { data: null, error: null };
      }

      // loadConversationSummaries
      if (query.table === "conversation_members" && filterValue(query, "eq", "user_id") === ME) {
        const [id] = filterValue(query, "in", "conversation_id") as string[];
        return { data: [{ conversation_id: id }], error: null };
      }

      if (query.table === "conversation_members") {
        const [id] = filterValue(query, "in", "conversation_id") as string[];
        return {
          data: [
            { conversation_id: id, user_id: DARA },
            { conversation_id: id, user_id: SOKHA },
          ],
          error: null,
        };
      }

      if (query.table === "conversations") {
        const [id] = filterValue(query, "in", "id") as string[];
        return {
          data: [{ ...directConversation, id, kind: "group", name: "Team", fallback: "T" }],
          error: null,
        };
      }

      return { data: [], error: null };
    });
  }

  it("creates a group with me as owner", async () => {
    const fake = useGroupDatabase({ existingProfiles: [DARA, SOKHA] });

    const response = await POST(
      postRequest({ kind: "group", name: "  Team  ", memberIds: [DARA, SOKHA, DARA, ME] }),
    );
    const result = await response.json();

    expect(response.status).toBe(201);
    expect(result.data).toMatchObject({ kind: "group", name: "Team", memberCount: 3 });

    const conversationInsert = fake.calls.find(
      (call) => call.table === "conversations" && call.operation === "insert",
    )!;
    expect(conversationInsert.payload).toMatchObject({ name: "Team", fallback: "T", kind: "group" });

    const membersInsert = fake.calls.find(
      (call) => call.table === "conversation_members" && call.operation === "insert",
    )!;
    const id = (conversationInsert.payload as { id: string }).id;
    expect(membersInsert.payload).toEqual([
      { conversation_id: id, user_id: ME, role: "owner" },
      { conversation_id: id, user_id: DARA, role: "member" },
      { conversation_id: id, user_id: SOKHA, role: "member" },
    ]);
  });

  it("requires a name", async () => {
    useGroupDatabase({ existingProfiles: [DARA] });

    const response = await POST(postRequest({ kind: "group", name: " ", memberIds: [DARA] }));

    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe("Group name is required");
  });

  it("requires at least one other member", async () => {
    useGroupDatabase({ existingProfiles: [] });

    const response = await POST(postRequest({ kind: "group", name: "Solo", memberIds: [ME] }));

    expect(response.status).toBe(400);
  });

  it("never puts the AI in a group", async () => {
    const response = await POST(postRequest({ kind: "group", name: "Team", memberIds: [COMPANION_ID] }));

    expect(response.status).toBe(400);
  });

  it("returns 404 when a member does not exist", async () => {
    const fake = useGroupDatabase({ existingProfiles: [DARA] });

    const response = await POST(
      postRequest({ kind: "group", name: "Team", memberIds: [DARA, SOKHA] }),
    );

    expect(response.status).toBe(404);
    expect(fake.calls.some((call) => call.operation === "insert")).toBe(false);
  });
});
