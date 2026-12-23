// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

import { resetDueMessagesTimer, sendDueMessages, type ScheduledRow } from "./scheduled";

const { notifyNewMessage, checkBlockedInDirect, resolveMentions } = vi.hoisted(() => ({
  notifyNewMessage: vi.fn(async () => {}),
  checkBlockedInDirect: vi.fn(async (): Promise<string | null> => null),
  resolveMentions: vi.fn(async (): Promise<string[]> => []),
}));

vi.mock("@/lib/push", () => ({
  notifyNewMessage,
  previewForPush: (row: { content?: string | null }) => row.content ?? "",
  schedulePush: (task: () => Promise<void>) => void task(),
}));
vi.mock("@/lib/chat/blocks", () => ({ checkBlockedInDirect }));
vi.mock("@/lib/chat/mentions", () => ({ resolveMentions }));

const NOW = Date.parse("2026-12-22T10:00:00.000Z");
const SENDER = "11111111-1111-1111-1111-111111111111";

function row(id: string, overrides: Partial<ScheduledRow> = {}): ScheduledRow {
  return {
    id,
    conversation_id: "team",
    sender_id: SENDER,
    content: `Message ${id}`,
    send_at: "2026-12-22T09:59:00.000Z",
    created_at: "2026-12-21T09:00:00.000Z",
    ...overrides,
  };
}

const filter = (query: FakeQuery, method: string, column: string) =>
  query.filters.find(([name, col]) => name === method && col === column)?.[2];

interface Setup {
  due?: ScheduledRow[];
  /** Rows the claim gets back (default: all due ones). */
  claimed?: ScheduledRow[];
  member?: boolean;
  insertError?: { message: string; code?: string } | null;
  dueError?: { message: string; code?: string } | null;
}

function database({ due = [], claimed = due, member = true, insertError = null, dueError = null }: Setup = {}) {
  return createFakeSupabase((query): FakeResult => {
    if (query.table === "scheduled_messages" && query.operation === "select") {
      return { data: dueError ? null : due.map(({ id }) => ({ id })), error: dueError };
    }
    if (query.table === "scheduled_messages" && query.operation === "delete") {
      return { data: claimed, error: null };
    }
    if (query.table === "conversation_members") {
      return { data: member ? { conversation_id: "team", role: "member" } : null, error: null };
    }
    if (query.table === "messages" && query.operation === "insert") {
      if (insertError) return { data: null, error: insertError };
      const payload = query.payload as { content: string };
      return { data: { id: `msg-${payload.content}`, ...payload, created_at: new Date(NOW).toISOString() }, error: null };
    }
    return { data: null, error: null };
  });
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  resetDueMessagesTimer();
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
});

describe("sendDueMessages", () => {
  it("sends each due message as a normal message from its sender, with mentions and a notification", async () => {
    resolveMentions.mockResolvedValueOnce(["22222222-2222-2222-2222-222222222222"]).mockResolvedValueOnce([]);
    const fake = database({ due: [row("b", { send_at: "2026-12-22T09:59:30.000Z" }), row("a")] });

    expect(await sendDueMessages(fake.client as never, { now: NOW })).toBe(2);

    const inserts = fake.calls.filter((query) => query.table === "messages" && query.operation === "insert");
    // Oldest first, whatever order the claim returned.
    expect(inserts.map((query) => query.payload)).toEqual([
      {
        conversation_id: "team",
        sender_id: SENDER,
        content: "Message a",
        mentions: ["22222222-2222-2222-2222-222222222222"],
        status: "sent",
      },
      { conversation_id: "team", sender_id: SENDER, content: "Message b", status: "sent" },
    ]);
    expect(notifyNewMessage).toHaveBeenCalledWith(fake.client, {
      conversationId: "team",
      senderId: SENDER,
      preview: "Message a",
      mentions: ["22222222-2222-2222-2222-222222222222"],
    });
  });

  it("claims only rows still due, by deleting them, so two servers never send one twice", async () => {
    const fake = database({ due: [row("a"), row("b")], claimed: [row("a")] });

    expect(await sendDueMessages(fake.client as never, { now: NOW })).toBe(1);

    const claim = fake.calls.find((query) => query.table === "scheduled_messages" && query.operation === "delete")!;
    expect(filter(claim, "in", "id")).toEqual(["a", "b"]);
    expect(filter(claim, "lte", "send_at")).toBe(new Date(NOW).toISOString());
    expect(fake.calls.filter((query) => query.table === "messages")).toHaveLength(1);
  });

  it("checks at most every 30 seconds per server, unless one sender's app asks for its chat", async () => {
    const fake = database({ due: [] });

    await sendDueMessages(fake.client as never, { now: NOW });
    await sendDueMessages(fake.client as never, { now: NOW + 10_000 });
    expect(fake.calls).toHaveLength(1);

    await sendDueMessages(fake.client as never, { now: NOW + 10_000, only: { conversationId: "team", senderId: SENDER } });
    expect(fake.calls).toHaveLength(2);
    const asked = fake.calls[1];
    expect(filter(asked, "eq", "conversation_id")).toBe("team");
    expect(filter(asked, "eq", "sender_id")).toBe(SENDER);

    await sendDueMessages(fake.client as never, { now: NOW + 30_000 });
    expect(fake.calls).toHaveLength(3);
  });

  it("drops a message its sender can no longer send: left the chat, or blocked", async () => {
    const left = database({ due: [row("a")], member: false });
    expect(await sendDueMessages(left.client as never, { now: NOW })).toBe(0);
    expect(left.calls.some((query) => query.table === "messages")).toBe(false);
    expect(left.calls.some((query) => query.operation === "insert")).toBe(false);

    resetDueMessagesTimer();
    checkBlockedInDirect.mockResolvedValueOnce("You can't message this person");
    const blocked = database({ due: [row("a")] });
    expect(await sendDueMessages(blocked.client as never, { now: NOW })).toBe(0);
    expect(blocked.calls.some((query) => query.operation === "insert")).toBe(false);
    expect(notifyNewMessage).not.toHaveBeenCalled();
  });

  it("puts a message back for another try when saving it fails", async () => {
    const fake = database({ due: [row("a")], insertError: { message: "timeout" } });

    expect(await sendDueMessages(fake.client as never, { now: NOW })).toBe(0);

    const putBack = fake.calls.find((query) => query.table === "scheduled_messages" && query.operation === "insert");
    expect(putBack?.payload).toEqual(row("a"));
    expect(notifyNewMessage).not.toHaveBeenCalled();
  });

  it("keeps a message for another try when sending it crashes", async () => {
    resolveMentions.mockRejectedValueOnce(new Error("network down"));
    const fake = database({ due: [row("a"), row("b")] });

    expect(await sendDueMessages(fake.client as never, { now: NOW })).toBe(1);

    const putBack = fake.calls.filter((query) => query.table === "scheduled_messages" && query.operation === "insert");
    expect(putBack.map((query) => query.payload)).toEqual([row("a")]);
  });

  it("stays quiet until the table exists", async () => {
    const fake = database({ dueError: { message: "missing", code: "PGRST205" } });

    expect(await sendDueMessages(fake.client as never, { now: NOW })).toBe(0);
    expect(consoleError).not.toHaveBeenCalled();
  });
});
