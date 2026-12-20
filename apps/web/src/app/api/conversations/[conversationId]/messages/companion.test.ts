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

import { POST } from "./route";

/* ============================================================
 * SENDING SOMETHING TO «មិត្ត AI»
 * ============================================================ */

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";
const REPLIED_TO = "33333333-3333-4333-8333-333333333333";

function useDatabase({ other = COMPANION_ID, sentToday = 0 } = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    switch (query.table) {
      case "conversations":
        return { data: { id: "c1", kind: "direct", direct_key: getDirectKey(ME, other) }, error: null };
      case "conversation_members":
        return filterValue(query, "neq", "user_id")
          ? { data: [{ user_id: other }], error: null }
          : { data: { conversation_id: "c1", role: "member" }, error: null };
      case "messages":
        if (query.operation === "insert") {
          return {
            data: { id: "m-new", image_url: null, created_at: "2026-12-20T10:00:00Z", ...(query.payload as object) },
            error: null,
          };
        }
        if ((query.options as { count?: string } | undefined)?.count) return { data: null, count: sentToday, error: null };
        return { data: query.single ? { id: REPLIED_TO } : [], error: null };
      default:
        return { data: [], error: null };
    }
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const send = (body: unknown) =>
  POST(new Request("http://x/api/conversations/c1/messages", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ conversationId: "c1" }),
  });

const saved = (calls: FakeQuery[]) => calls.filter((call) => call.table === "messages" && call.operation === "insert");

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  mockRequireUser.mockResolvedValue({ id: ME });
});

afterEach(() => vi.unstubAllEnvs());

describe("sending a message to the AI", () => {
  it.each([
    ["text", { text: "សួស្តី" }],
    ["a sticker", { sticker: "🎉" }],
    ["a reply", { text: "yes", replyToId: REPLIED_TO }],
  ])("%s is saved and answered", async (_what, body) => {
    const { calls, client } = useDatabase();

    expect((await send(body)).status).toBe(201);

    expect(saved(calls)).toHaveLength(1);
    expect(mockReply).toHaveBeenCalledTimes(1);
    expect(mockReply).toHaveBeenCalledWith(client, { conversationId: "c1", userId: ME, messageId: "m-new", helpOnly: false });
    // The AI has no phone to notify.
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it.each([
    ["a photo", { imagePath: `${ME}/c1/a.png` }],
    ["a photo with words", { text: "look", imagePath: `${ME}/c1/a.png` }],
    ["a file", { file: { path: `${ME}/c1/a.pdf`, name: "a.pdf", size: 10, type: "application/pdf" } }],
    ["a voice message", { file: { path: `${ME}/c1/a.webm`, name: "a.webm", size: 10, type: "audio/webm" }, voiceDurationMs: 900 }],
    ["a GIF", { gifUrl: "https://media.tenor.com/x/y.gif" }],
    ["a location", { location: { lat: 11.55, lng: 104.92 } }],
    ["a forwarded message", { forwardFromId: REPLIED_TO }],
  ])("refuses %s, which it can't see", async (_what, body) => {
    const { calls } = useDatabase();

    const response = await send(body);

    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe("The AI can only read text and stickers.");
    expect(saved(calls)).toHaveLength(0);
    expect(mockReply).not.toHaveBeenCalled();
  });

  it("says so while the AI is switched off, instead of leaving people waiting", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { calls } = useDatabase();

    const response = await send({ text: "hello" });

    expect(response.status).toBe(503);
    expect(saved(calls)).toHaveLength(0);
    expect(mockReply).not.toHaveBeenCalled();
  });

  it("stops at 50 messages a day, counted from midnight in Phnom Penh", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-20T18:30:00Z"), toFake: ["Date"] });
    const { calls } = useDatabase({ sentToday: 50 });

    const response = await send({ text: "hello" });

    expect(response.status).toBe(429);
    expect((await response.json()).message).toBe("You reached today's limit for the AI. You can write again after midnight.");
    expect(saved(calls)).toHaveLength(0);

    const count = calls.find((call) => (call.options as { count?: string } | undefined)?.count)!;
    expect(filterValue(count, "eq", "sender_id")).toBe(ME);
    // 18:30 UTC is already the 21st there.
    expect(filterValue(count, "gte", "created_at")).toBe("2026-12-20T17:00:00.000Z");
    vi.useRealTimers();
  });

  it("allows the 50th", async () => {
    useDatabase({ sentToday: 49 });
    expect((await send({ text: "hello" })).status).toBe(201);
  });

  it("follows the limit set for this app", async () => {
    vi.stubEnv("COMPANION_DAILY_MESSAGES", "3");
    useDatabase({ sentToday: 3 });
    expect((await send({ text: "hello" })).status).toBe(429);
  });

  it.each([
    ["the limit is reached", { sentToday: 50 }, "test-key"],
    ["it is switched off", {}, ""],
  ])("still gives the help numbers when %s", async (_when, database, key) => {
    vi.stubEnv("ANTHROPIC_API_KEY", key);
    const { calls } = useDatabase(database);

    expect((await send({ text: "ខ្ញុំចង់ស្លាប់" })).status).toBe(201);
    expect(saved(calls)).toHaveLength(1);
    expect(mockReply).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ helpOnly: true }));
  });
});

describe("sending a message to a person", () => {
  it.each([["with", "test-key"], ["without", ""]])("never involves the AI (%s a key)", async (_when, key) => {
    vi.stubEnv("ANTHROPIC_API_KEY", key);
    const { calls } = useDatabase({ other: DARA, sentToday: 500 });

    expect((await send({ text: "ខ្ញុំចង់ស្លាប់" })).status).toBe(201);
    expect((await send({ location: { lat: 11.55, lng: 104.92 } })).status).toBe(201);

    expect(saved(calls)).toHaveLength(2);
    expect(mockReply).not.toHaveBeenCalled();
    expect(mockNotify).toHaveBeenCalledTimes(2);
  });
});
