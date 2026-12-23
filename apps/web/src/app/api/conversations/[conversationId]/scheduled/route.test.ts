// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetDueMessagesTimer } from "@/lib/chat/scheduled";
import { COMPANION_ID } from "@/lib/companion/shared";
import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

import { GET, POST } from "./route";

const { requireUser, createSupabaseAdminClient, checkBlockedInDirect } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  checkBlockedInDirect: vi.fn(async (): Promise<string | null> => null),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient }));
vi.mock("@/lib/chat/blocks", () => ({ checkBlockedInDirect }));
vi.mock("@/lib/chat/mentions", () => ({ resolveMentions: async () => [] }));
vi.mock("@/lib/push", () => ({
  notifyNewMessage: async () => {},
  previewForPush: () => "",
  schedulePush: () => {},
}));

const ME = "11111111-1111-1111-1111-111111111111";
const STRANGER = "33333333-3333-3333-3333-333333333333";
const NOW = Date.parse("2026-12-22T10:00:00.000Z");
const IN_AN_HOUR = "2026-12-22T11:00:00.000Z";

const filter = (query: FakeQuery, method: string, column: string) =>
  query.filters.find(([name, col]) => name === method && col === column)?.[2];

const waiting = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  conversation_id: "team",
  sender_id: ME,
  content: "Happy birthday!",
  send_at: "2026-12-23T00:00:00+00:00",
  created_at: "2026-12-22T09:00:00+00:00",
};

interface Setup {
  directKey?: string | null;
  pending?: number;
  missingTable?: boolean;
}

function database({ directKey = null, pending = 0, missingTable = false }: Setup = {}) {
  const missing = { message: "missing", code: "PGRST205" };
  const fake = createFakeSupabase((query): FakeResult => {
    if (query.table === "conversation_members") {
      return { data: filter(query, "eq", "user_id") === ME ? { conversation_id: "team", role: "member" } : null, error: null };
    }
    if (query.table === "conversations") return { data: { direct_key: directKey }, error: null };
    if (query.table === "scheduled_messages") {
      if (missingTable) return { data: null, error: missing };
      if (query.operation === "insert") {
        return { data: { id: waiting.id, created_at: waiting.created_at, ...(query.payload as object) }, error: null };
      }
      // Due ones (none here).
      if (filter(query, "lte", "send_at")) return { data: [], error: null };
      if ((query.options as { head?: boolean } | undefined)?.head) return { data: null, error: null, count: pending };
      return { data: [waiting], error: null };
    }
    return { data: null, error: null };
  });
  createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake;
}

const context = { params: Promise.resolve({ conversationId: "team" }) };
const get = () => GET(new Request("http://localhost/api"), context);
const post = (body: unknown) =>
  POST(new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) }), context);
const as = (userId: string | null) => requireUser.mockResolvedValue(userId ? { id: userId } : null);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  resetDueMessagesTimer();
  resetRateLimits();
  as(ME);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /scheduled", () => {
  it("lists my waiting messages in this chat, after sending any whose time has come", async () => {
    const fake = database();

    expect(await (await get()).json()).toEqual({
      success: true,
      data: [{ id: waiting.id, text: "Happy birthday!", sendAt: "2026-12-23T00:00:00.000Z", createdAt: "2026-12-22T09:00:00.000Z" }],
    });

    const [due, list] = fake.calls.filter((query) => query.table === "scheduled_messages");
    expect(filter(due, "lte", "send_at")).toBe(new Date(NOW).toISOString());
    expect(filter(due, "eq", "sender_id")).toBe(ME);
    expect(filter(list, "eq", "conversation_id")).toBe("team");
    expect(filter(list, "eq", "sender_id")).toBe(ME);
  });

  it("is only for signed-in members", async () => {
    database();
    as(null);
    expect((await get()).status).toBe(401);
    as(STRANGER);
    expect((await get()).status).toBe(403);
  });

  it("shows an empty list until the table exists", async () => {
    database({ missingTable: true });
    expect(await (await get()).json()).toEqual({ success: true, data: [] });
  });
});

describe("POST /scheduled", () => {
  it("keeps the message for later, only visible to me", async () => {
    const fake = database();

    const response = await post({ text: "  Happy birthday!  ", sendAt: IN_AN_HOUR });

    expect(response.status).toBe(201);
    expect((await response.json()).data).toMatchObject({ text: "Happy birthday!", sendAt: IN_AN_HOUR });
    const insert = fake.calls.find((query) => query.operation === "insert")!;
    expect(insert.payload).toEqual({ conversation_id: "team", sender_id: ME, content: "Happy birthday!", send_at: IN_AN_HOUR });
  });

  it("needs text, and a time from now to 60 days ahead", async () => {
    database();

    expect((await post({ text: "   ", sendAt: IN_AN_HOUR })).status).toBe(400);
    expect((await post({ text: "x".repeat(4001), sendAt: IN_AN_HOUR })).status).toBe(400);
    expect((await post({ text: "Hi", sendAt: "not a time" })).status).toBe(400);

    const past = await post({ text: "Hi", sendAt: "2026-12-22T09:00:00.000Z" });
    expect(past.status).toBe(400);
    expect((await past.json()).message).toBe("Pick a time at least 1 minute from now");

    const tooFar = await post({ text: "Hi", sendAt: "2027-03-01T00:00:00.000Z" });
    expect((await tooFar.json()).message).toBe("You can schedule up to 60 days ahead");
  });

  it("can't schedule to the AI, to someone blocked, or past 100 waiting in one chat", async () => {
    database({ directKey: `${ME}:${COMPANION_ID}` });
    expect((await post({ text: "Hi", sendAt: IN_AN_HOUR })).status).toBe(400);

    database();
    checkBlockedInDirect.mockResolvedValueOnce("You can't message this person");
    expect((await post({ text: "Hi", sendAt: IN_AN_HOUR })).status).toBe(403);

    const full = database({ pending: 100 });
    expect((await post({ text: "Hi", sendAt: IN_AN_HOUR })).status).toBe(409);
    expect(full.calls.some((query) => query.operation === "insert")).toBe(false);
  });

  it("is only for signed-in members", async () => {
    database();
    as(null);
    expect((await post({ text: "Hi", sendAt: IN_AN_HOUR })).status).toBe(401);
    as(STRANGER);
    expect((await post({ text: "Hi", sendAt: IN_AN_HOUR })).status).toBe(403);
  });

  it("says it isn't available until the table exists", async () => {
    database({ missingTable: true });
    const response = await post({ text: "Hi", sendAt: IN_AN_HOUR });
    expect(response.status).toBe(503);
  });
});
