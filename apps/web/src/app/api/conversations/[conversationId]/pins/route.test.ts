import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
}));

import { POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const MESSAGE_ID = "22222222-2222-4222-8222-222222222222";

interface State {
  member?: boolean;
  message?: Record<string, unknown> | null;
  pinCount?: number;
}

function useDatabase(state: State = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "conversation_members") {
      return {
        data: state.member === false ? null : { conversation_id: "c1", role: "member" },
        error: null,
      };
    }

    if (query.table === "messages" && query.single) {
      return {
        data:
          state.message === undefined
            ? { id: MESSAGE_ID, deleted_at: null, pinned_at: null }
            : state.message,
        error: null,
      };
    }

    if (query.table === "messages" && query.operation === "select") {
      return {
        data: Array.from({ length: state.pinCount ?? 0 }, (_, i) => ({ id: `p${i}` })),
        error: null,
      };
    }

    return { data: null, error: null };
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const pin = (body: unknown) =>
  POST(
    new Request("http://localhost:3000/api/conversations/c1/pins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ conversationId: "c1" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST /api/conversations/[conversationId]/pins", () => {
  it("returns 401 when not signed in", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await pin({ messageId: MESSAGE_ID, pinned: true })).status).toBe(401);
  });

  it("validates the body", async () => {
    useDatabase();
    expect((await pin({ messageId: "x", pinned: true })).status).toBe(400);
    expect((await pin({ messageId: MESSAGE_ID })).status).toBe(400);
  });

  it("only lets members pin", async () => {
    useDatabase({ member: false });
    expect((await pin({ messageId: MESSAGE_ID, pinned: true })).status).toBe(403);
  });

  it("pins a message and records who pinned it", async () => {
    const fake = useDatabase();

    const response = await pin({ messageId: MESSAGE_ID, pinned: true });

    expect(response.status).toBe(200);
    expect((await response.json()).data.pinnedAt).toEqual(expect.any(String));

    const update = fake.calls.find((call) => call.operation === "update");
    expect(update?.payload).toMatchObject({ pinned_by: ME });
    expect(update?.filters).toContainEqual(["eq", "conversation_id", "c1"]);
  });

  it("unpins", async () => {
    const fake = useDatabase({
      message: { id: MESSAGE_ID, deleted_at: null, pinned_at: "2026-12-19T00:00:00Z" },
    });

    const response = await pin({ messageId: MESSAGE_ID, pinned: false });

    expect((await response.json()).data.pinnedAt).toBeNull();
    expect(fake.calls.find((call) => call.operation === "update")?.payload).toEqual({
      pinned_at: null,
      pinned_by: null,
    });
  });

  it("limits the number of pins", async () => {
    useDatabase({ pinCount: 20 });
    expect((await pin({ messageId: MESSAGE_ID, pinned: true })).status).toBe(409);
  });

  it("returns 404 for a deleted message", async () => {
    useDatabase({ message: { id: MESSAGE_ID, deleted_at: "2026-12-19T00:00:00Z", pinned_at: null } });
    expect((await pin({ messageId: MESSAGE_ID, pinned: true })).status).toBe(404);
  });
});
