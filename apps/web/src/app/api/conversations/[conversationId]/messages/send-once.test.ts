// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { COMPANION_ID } from "@/lib/companion/shared";
import { getDirectKey } from "@/lib/profiles/profile";
import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, filterValue, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());
const mockReply = vi.hoisted(() => vi.fn(async () => undefined));
const mockNotify = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));
vi.mock("@/lib/companion/reply", () => ({ replyAsCompanion: mockReply }));
vi.mock("@/lib/push", async (original) => ({ ...(await original<typeof import("@/lib/push")>()), notifyNewMessage: mockNotify }));
vi.mock("@/lib/chat/forward", () => ({ prepareForward: async () => ({ ok: true, fields: { content: "Copied", forwarded: true } }) }));

import { POST } from "./route";

/* ============================================================
 * ONE MESSAGE, HOWEVER OFTEN IT IS SENT
 *
 * On a bad connection the answer can get lost after the message
 * was saved. The app then sends it again, with the same id.
 * ============================================================ */

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";
const ID = "44444444-4444-4444-8444-444444444444";

type Row = Record<string, unknown> & { id: string };

/** Keeps messages by id and refuses an id it has, as Postgres does. */
function useDatabase({ other = DARA, rows = [] as Row[], sentToday = 0 } = {}) {
  const saved = new Map(rows.map((row) => [row.id, row]));
  const state = { blocked: false, hidden: 0 };

  const fake = createFakeSupabase((query: FakeQuery) => {
    switch (query.table) {
      case "conversations":
        return { data: { id: "c1", kind: "direct", direct_key: getDirectKey(ME, other) }, error: null };
      case "conversation_members":
        return filterValue(query, "neq", "user_id")
          ? { data: [{ user_id: other }], error: null }
          : { data: { conversation_id: "c1", role: "member" }, error: null };
      case "blocks":
        return { data: state.blocked ? [{ blocker_id: other, blocked_id: ME }] : [], error: null };
      case "messages": {
        if (query.operation === "insert") {
          const row = { id: "made-by-the-database", image_url: null, created_at: "2026-12-24T10:00:00Z", ...(query.payload as object) };
          if (saved.has(row.id)) return { data: null, error: { code: "23505", message: "duplicate key value" } };
          saved.set(row.id, row);
          return { data: row, error: null };
        }
        if ((query.options as { count?: string } | undefined)?.count) return { data: null, count: sentToday + saved.size, error: null };
        // Not there yet for the first `hidden` looks: the other request is still saving it.
        if (state.hidden > 0) {
          state.hidden -= 1;
          return { data: null, error: null };
        }
        return { data: saved.get(filterValue(query, "eq", "id") as string) ?? null, error: null };
      }
      default:
        return { data: [], error: null };
    }
  });

  mockAdminClient.mockReturnValue(fake.client);
  return { calls: fake.calls, saved, state };
}

const send = async (body: unknown) => {
  const response = await POST(new Request("http://x/api/conversations/c1/messages", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ conversationId: "c1" }),
  });
  return { status: response.status, body: await response.json() };
};

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  mockRequireUser.mockResolvedValue({ id: ME });
});

afterEach(() => vi.unstubAllEnvs());

describe("sending the same message again", () => {
  it("saves it under the id the app gave it", async () => {
    const { saved } = useDatabase();

    const answer = await send({ id: ID, text: "Hello" });

    expect(answer.status).toBe(201);
    expect(answer.body.data).toMatchObject({ id: ID, text: "Hello" });
    expect([...saved.keys()]).toEqual([ID]);
  });

  it("answers with the saved one: no second message, no second notification", async () => {
    const { saved } = useDatabase();
    await send({ id: ID, text: "Hello" });

    const again = await send({ id: ID, text: "Hello" });

    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ success: true, data: { id: ID, text: "Hello" } });
    expect(saved.size).toBe(1);
    expect(mockNotify).toHaveBeenCalledTimes(1);
  });

  it("does so too when both arrive at the same moment", async () => {
    const { saved, state } = useDatabase({ rows: [{ id: ID, conversation_id: "c1", sender_id: ME, content: "Hello", status: "sent", created_at: "2026-12-24T10:00:00Z" }] });
    state.hidden = 1;

    const answer = await send({ id: ID, text: "Hello" });

    expect(answer.status).toBe(200);
    expect(answer.body.data).toMatchObject({ id: ID, text: "Hello" });
    expect(saved.size).toBe(1);
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it("still says it was sent when I have been blocked since", async () => {
    const { state } = useDatabase();
    await send({ id: ID, text: "Hello" });
    state.blocked = true;

    expect((await send({ id: ID, text: "Hello" })).status).toBe(200);
    // A new one is refused, as before.
    expect((await send({ text: "Hello?" })).status).toBe(403);
  });

  it("asks the AI once, also when it was the last message of the day", async () => {
    useDatabase({ other: COMPANION_ID, sentToday: 49 });
    expect((await send({ id: ID, text: "Hello" })).status).toBe(201);

    expect((await send({ id: ID, text: "Hello" })).status).toBe(200);
    expect(mockReply).toHaveBeenCalledTimes(1);
  });

  it("forwards a message once", async () => {
    const { saved } = useDatabase();
    const body = { id: ID, forwardFromId: "33333333-3333-4333-8333-333333333333" };

    expect((await send(body)).status).toBe(201);
    expect((await send(body)).status).toBe(200);
    expect([...saved.keys()]).toEqual([ID]);
    expect(mockNotify).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["from someone else", { conversation_id: "c1", sender_id: DARA }],
    ["in another chat", { conversation_id: "c2", sender_id: ME }],
  ])("never shows a message %s that has this id", async (_whose, owner) => {
    const { saved } = useDatabase({ rows: [{ id: ID, content: "Secret", status: "sent", created_at: "2026-12-24T10:00:00Z", ...owner }] });

    const answer = await send({ id: ID, text: "Hello" });

    expect(answer.status).toBe(409);
    expect(JSON.stringify(answer.body)).not.toContain("Secret");
    expect(saved.size).toBe(1);
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it("refuses an id that isn't one", async () => {
    const { saved } = useDatabase();

    expect((await send({ id: "1", text: "Hello" })).status).toBe(400);
    expect((await send({ id: 1, text: "Hello" })).status).toBe(400);
    expect(saved.size).toBe(0);
  });

  it("lets the database make the id for a version of the app that sends none", async () => {
    const { calls, saved } = useDatabase();

    expect((await send({ text: "Hello" })).status).toBe(201);
    expect(calls.find((call) => call.operation === "insert")!.payload).not.toHaveProperty("id");
    expect([...saved.keys()]).toEqual(["made-by-the-database"]);
  });
});
