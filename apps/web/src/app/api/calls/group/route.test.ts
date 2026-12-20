// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { POST as ACTION } from "./[callId]/route";
import { POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const CALL = "44444444-4444-4444-8444-444444444444";
const MESSAGE = "55555555-5555-4555-8555-555555555555";

interface State {
  kind?: "group" | "direct";
  member?: boolean;
  calls?: Record<string, unknown>[];
  live?: string[];
}

function useDatabase({ kind = "group", member = true, calls = [], live = [] }: State = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    switch (query.table) {
      case "conversation_members":
        return { data: member ? { conversation_id: "g1", role: "member" } : null, error: null };
      case "conversations":
        return { data: { kind }, error: null };
      case "group_calls":
        if (query.operation === "insert") {
          return {
            data: { id: CALL, conversation_id: "g1", started_by: ME, video: true, message_id: null, started_at: new Date().toISOString(), ended_at: null },
            error: null,
          };
        }
        if (query.operation === "update") return { data: [{ id: CALL }], error: null };
        return { data: query.single ? (calls[0] ?? null) : calls, error: null };
      case "group_call_participants":
        if (query.operation === "select") {
          return { data: live.map((user_id) => ({ user_id })), error: null };
        }
        return { data: null, error: null };
      case "messages":
        return { data: { id: MESSAGE }, error: null };
      default:
        return { data: null, error: null };
    }
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const post = (body: unknown) =>
  POST(new Request("http://x/api/calls/group", { method: "POST", body: JSON.stringify(body) }));

const action = (body: unknown) =>
  ACTION(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ callId: CALL }),
  });

const runningCall = {
  id: CALL,
  conversation_id: "g1",
  started_by: ME,
  video: false,
  message_id: MESSAGE,
  started_at: "2026-12-20T10:00:00Z",
  ended_at: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST /api/calls/group", () => {
  it("only works in groups I'm in", async () => {
    useDatabase({ kind: "direct" });
    expect((await post({ conversationId: "g1" })).status).toBe(400);

    useDatabase({ member: false });
    expect((await post({ conversationId: "g1" })).status).toBe(403);
  });

  it("starts a call and posts its chat message", async () => {
    const fake = useDatabase();
    const response = await post({ conversationId: "g1", video: true });

    expect(response.status).toBe(201);
    const message = fake.calls.find((call) => call.table === "messages" && call.operation === "insert");
    expect(message?.payload).toMatchObject({
      sender_id: ME,
      call_info: { callId: CALL, video: true, group: true, status: "ongoing" },
    });
  });

  it("returns the running call instead of starting another", async () => {
    const fake = useDatabase({ calls: [runningCall], live: ["someone"] });
    const body = await (await post({ conversationId: "g1" })).json();

    expect(body.data).toMatchObject({ created: false, call: { id: CALL, participantIds: ["someone"] } });
    expect(fake.calls.some((call) => call.table === "group_calls" && call.operation === "insert")).toBe(false);
  });
});

describe("POST /api/calls/group/[callId]", () => {
  it("joins and returns who to connect to", async () => {
    const fake = useDatabase({ calls: [runningCall], live: ["a", "b"] });
    const body = await (await action({ action: "join" })).json();

    expect(body.data.otherIds).toEqual(["a", "b"]);
    const upsert = fake.calls.find((call) => call.table === "group_call_participants" && call.operation === "upsert");
    expect(upsert?.payload).toMatchObject({ call_id: CALL, user_id: ME, left_at: null });
  });

  it("refuses a full call", async () => {
    useDatabase({ calls: [runningCall], live: ["1", "2", "3", "4", "5", "6", "7", "8"] });
    expect((await action({ action: "join" })).status).toBe(409);
  });

  it("ends the call when the last person leaves", async () => {
    const fake = useDatabase({ calls: [runningCall], live: [] });
    expect((await action({ action: "leave" })).status).toBe(200);

    const ended = fake.calls.find((call) => call.table === "group_calls" && call.operation === "update");
    expect(ended?.payload).toMatchObject({ ended_at: expect.any(String) });

    const message = fake.calls.find((call) => call.table === "messages" && call.operation === "update");
    expect(message?.payload).toMatchObject({ call_info: { callId: CALL, group: true } });
  });

  it("returns 410 for a finished call", async () => {
    useDatabase({ calls: [{ ...runningCall, ended_at: "2026-12-20T11:00:00Z" }] });
    expect((await action({ action: "join" })).status).toBe(410);
  });
});
