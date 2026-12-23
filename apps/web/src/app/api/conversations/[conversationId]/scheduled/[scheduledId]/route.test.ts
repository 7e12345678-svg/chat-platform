// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

import { DELETE, POST } from "./route";

const { requireUser, createSupabaseAdminClient, checkBlockedInDirect, notifyNewMessage } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  checkBlockedInDirect: vi.fn(async (): Promise<string | null> => null),
  notifyNewMessage: vi.fn(async () => {}),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient }));
vi.mock("@/lib/chat/blocks", () => ({ checkBlockedInDirect }));
vi.mock("@/lib/chat/mentions", () => ({ resolveMentions: async () => [] }));
vi.mock("@/lib/push", () => ({
  notifyNewMessage,
  previewForPush: (row: { content?: string | null }) => row.content ?? "",
  schedulePush: (task: () => Promise<void>) => void task(),
}));
vi.mock("@/lib/chat/message-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat/message-api")>()),
  toApiMessages: async (_supabase: unknown, rows: { id: string; content: string }[]) =>
    rows.map((row) => ({ id: row.id, text: row.content, sender: "me" })),
}));

const ME = "11111111-1111-1111-1111-111111111111";
const STRANGER = "33333333-3333-3333-3333-333333333333";
const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const filter = (query: FakeQuery, method: string, column: string) =>
  query.filters.find(([name, col]) => name === method && col === column)?.[2];

const waiting = {
  id: ID,
  conversation_id: "team",
  sender_id: ME,
  content: "See you at 9",
  send_at: "2026-12-23T00:00:00+00:00",
  created_at: "2026-12-22T09:00:00+00:00",
};

function database({ found = true } = {}) {
  const fake = createFakeSupabase((query): FakeResult => {
    if (query.table === "conversation_members") {
      return { data: filter(query, "eq", "user_id") === ME ? { conversation_id: "team", role: "member" } : null, error: null };
    }
    if (query.table === "scheduled_messages" && query.operation === "delete") {
      const columns = query.columns ?? "";
      return { data: found ? [columns === "id" ? { id: ID } : waiting] : [], error: null };
    }
    if (query.table === "messages" && query.operation === "insert") {
      return { data: { id: "message-1", ...(query.payload as object) }, error: null };
    }
    return { data: null, error: null };
  });
  createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
}

const context = (scheduledId = ID) => ({ params: Promise.resolve({ conversationId: "team", scheduledId }) });
const request = (method: string) => new Request("http://localhost/api", { method });
const as = (userId: string | null) => requireUser.mockResolvedValue(userId ? { id: userId } : null);

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  as(ME);
});

describe("POST /scheduled/[id]: send now", () => {
  it("sends my message right away and tells the others", async () => {
    const fake = database();

    const response = await POST(request("POST"), context());

    expect(response.status).toBe(201);
    expect((await response.json()).data).toEqual({ id: "message-1", text: "See you at 9", sender: "me" });

    const claim = fake.calls.find((query) => query.table === "scheduled_messages")!;
    expect(claim.operation).toBe("delete");
    expect(filter(claim, "eq", "id")).toBe(ID);
    expect(filter(claim, "eq", "sender_id")).toBe(ME);
    expect(filter(claim, "eq", "conversation_id")).toBe("team");
    expect(notifyNewMessage).toHaveBeenCalledWith(fake.client, expect.objectContaining({ conversationId: "team", senderId: ME }));
  });

  it("answers 404 when it was already sent or cancelled", async () => {
    database({ found: false });
    const response = await POST(request("POST"), context());
    expect(response.status).toBe(404);
    expect((await response.json()).message).toBe("This message was already sent or cancelled");
  });

  it("refuses when the other person blocked me", async () => {
    const fake = database();
    checkBlockedInDirect.mockResolvedValueOnce("You can't message this person");

    const response = await POST(request("POST"), context());

    expect(response.status).toBe(403);
    expect(fake.calls.some((query) => query.table === "messages")).toBe(false);
  });
});

describe("DELETE /scheduled/[id]: cancel", () => {
  it("cancels only my own message in this chat", async () => {
    const fake = database();

    const response = await DELETE(request("DELETE"), context());

    expect(await response.json()).toEqual({ success: true });
    const removal = fake.calls.find((query) => query.table === "scheduled_messages")!;
    expect(removal.operation).toBe("delete");
    expect(filter(removal, "eq", "id")).toBe(ID);
    expect(filter(removal, "eq", "sender_id")).toBe(ME);
    expect(filter(removal, "eq", "conversation_id")).toBe("team");
  });

  it("answers 404 when there is nothing to cancel", async () => {
    database({ found: false });
    expect((await DELETE(request("DELETE"), context())).status).toBe(404);
    expect((await DELETE(request("DELETE"), context("not-an-id"))).status).toBe(404);
  });

  it("is only for signed-in members", async () => {
    database();
    as(null);
    expect((await DELETE(request("DELETE"), context())).status).toBe(401);
    expect((await POST(request("POST"), context())).status).toBe(401);
    as(STRANGER);
    expect((await DELETE(request("DELETE"), context())).status).toBe(403);
    expect((await POST(request("POST"), context())).status).toBe(403);
  });
});
