import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, filterValue, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());
const mockSchedulePush = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
}));

vi.mock("@/lib/push", () => ({
  schedulePush: mockSchedulePush,
  sendPushToUsers: vi.fn(),
}));

import { GET, POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const CALL_ID = "44444444-4444-4444-8444-444444444444";

interface State {
  kind?: "direct" | "group";
  members?: string[];
  blocks?: { blocker_id: string; blocked_id: string }[];
  /** Group calls: a running call that I joined. */
  inCall?: boolean;
}

function useDatabase(state: State = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "conversations") {
      return { data: { id: "c1", kind: state.kind ?? "direct" }, error: null };
    }

    if (query.table === "conversation_members") {
      return {
        data: (state.members ?? [ME, DARA]).map((user_id) => ({ user_id })),
        error: null,
      };
    }

    if (query.table === "blocks") {
      return { data: state.blocks ?? [], error: null };
    }

    if (query.table === "group_calls" || query.table === "group_call_participants") {
      return { data: state.inCall ? { id: CALL_ID, user_id: ME } : null, error: null };
    }

    return { data: null, error: null };
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const signal = (overrides: Record<string, unknown> = {}) =>
  POST(
    new Request("http://localhost:3000/api/calls/signal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId: "c1",
        callId: CALL_ID,
        toUserId: DARA,
        kind: "offer",
        payload: { sdp: "v=0", video: true },
        ...overrides,
      }),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST /api/calls/signal", () => {
  it("returns 401 when not signed in", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await signal()).status).toBe(401);
  });

  it("rejects an unknown signal kind", async () => {
    useDatabase();
    expect((await signal({ kind: "hack" })).status).toBe(400);
  });

  it("rejects group signals unless I joined that group call", async () => {
    useDatabase({ kind: "group" });
    expect((await signal()).status).toBe(403);
  });

  it("relays signals inside a group call I joined", async () => {
    const fake = useDatabase({ kind: "group", inCall: true });
    expect((await signal({ kind: "state", payload: { muted: true, group: true } })).status).toBe(200);
    expect(fake.calls.some((call) => call.table === "call_signals" && call.operation === "insert")).toBe(true);
  });

  it("rejects people outside the conversation", async () => {
    useDatabase({ members: [DARA, STRANGER] });
    expect((await signal()).status).toBe(403);

    useDatabase();
    expect((await signal({ toUserId: STRANGER })).status).toBe(403);
  });

  it("refuses a call when blocked", async () => {
    useDatabase({ blocks: [{ blocker_id: DARA, blocked_id: ME }] });
    expect((await signal()).status).toBe(403);
  });

  it("still lets a blocked call be ended", async () => {
    useDatabase({ blocks: [{ blocker_id: DARA, blocked_id: ME }] });
    expect((await signal({ kind: "end", payload: undefined })).status).toBe(200);
  });

  it("stores the signal for the receiver", async () => {
    const fake = useDatabase();

    const response = await signal();

    expect(response.status).toBe(200);

    const insert = fake.calls.find(
      (call) => call.table === "call_signals" && call.operation === "insert",
    );
    expect(insert?.payload).toEqual({
      conversation_id: "c1",
      call_id: CALL_ID,
      from_user_id: ME,
      to_user_id: DARA,
      kind: "offer",
      payload: { sdp: "v=0", video: true },
    });
  });

  it("rejects an oversized payload", async () => {
    useDatabase();
    expect(
      (await signal({ payload: { sdp: "x".repeat(40 * 1024) } })).status,
    ).toBe(413);
  });
  it("wakes the other person's phone for a new call", async () => {
    useDatabase();
    expect((await signal()).status).toBe(200);
    expect(mockSchedulePush).toHaveBeenCalledTimes(1);
  });

  it("does not ring again when a running call reconnects (ICE restart offer)", async () => {
    useDatabase();
    const response = await signal({ payload: { sdp: "v=0", video: false, restart: true } });

    expect(response.status).toBe(200);
    expect(mockSchedulePush).not.toHaveBeenCalled();
  });

  const stored = (fake: ReturnType<typeof useDatabase>) =>
    fake.calls.filter((call) => call.table === "call_signals" && call.operation === "insert").map((call) => call.payload);

  it.each(["answer", "decline"])("tells my other devices to stop ringing: %s", async (kind) => {
    const fake = useDatabase();

    expect((await signal({ kind, payload: { sdp: "v=0" } })).status).toBe(200);

    // Both in one insert; my own copy doesn't need the media details.
    expect(stored(fake)).toEqual([
      [
        expect.objectContaining({ from_user_id: ME, to_user_id: DARA, kind, payload: { sdp: "v=0" } }),
        expect.objectContaining({ from_user_id: ME, to_user_id: ME, kind, payload: null }),
      ],
    ]);
  });

  it("doesn't do so in a group call, which rings nobody", async () => {
    const fake = useDatabase({ kind: "group", inCall: true });
    await signal({ kind: "answer", payload: { sdp: "v=0", group: true } });

    expect(stored(fake)).toEqual([expect.objectContaining({ to_user_id: DARA })]);
  });
});

describe("GET /api/calls/signal: is somebody calling me right now?", () => {
  const row = (id: string, kind: string, payload: unknown = null) => ({
    id,
    conversation_id: "c1",
    call_id: CALL_ID,
    from_user_id: DARA,
    to_user_id: ME,
    kind,
    payload,
    created_at: "2026-12-23T08:00:00.000Z",
  });
  const offer = row("s1", "offer", { sdp: "v=0", video: true });

  /** `toMe`: all signals of the call, `mine`: what I answered. */
  function ringing({ offers = [offer], toMe = [offer], mine = [] }: { offers?: unknown[]; toMe?: unknown[]; mine?: unknown[] }) {
    const fake = createFakeSupabase((query: FakeQuery) => {
      if (filterValue(query, "eq", "from_user_id") === ME) return { data: mine, error: null };
      if (filterValue(query, "eq", "kind") === "offer") return { data: offers, error: null };
      return { data: toMe, error: null };
    });
    mockAdminClient.mockReturnValue(fake.client);
    return fake;
  }
  const ask = async () => (await (await GET()).json()) as { data: { id: string }[] };

  it("returns 401 when not signed in", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await GET()).status).toBe(401);
  });

  it("gives the offer and what came after it, oldest first", async () => {
    const ice = row("s2", "ice", { candidate: { candidate: "x" } });
    const fake = ringing({ toMe: [offer, ice] });

    expect((await ask()).data.map(({ id }) => id)).toEqual(["s1", "s2"]);

    // Only signals sent to me, and only while it can still ring.
    expect(filterValue(fake.calls[0], "eq", "to_user_id")).toBe(ME);
    const since = Date.parse(filterValue(fake.calls[0], "gt", "created_at") as string);
    expect(Date.now() - since).toBeGreaterThanOrEqual(45_000);
    expect(Date.now() - since).toBeLessThan(50_000);
  });

  it("gives nothing when nobody calls", async () => {
    ringing({ offers: [] });
    expect((await ask()).data).toEqual([]);
  });

  it("gives nothing when the caller hung up", async () => {
    ringing({ toMe: [offer, row("s2", "end")] });
    expect((await ask()).data).toEqual([]);
  });

  it("gives nothing when I answered or declined it already", async () => {
    ringing({ mine: [{ id: "a1" }] });
    expect((await ask()).data).toEqual([]);
  });

  it("doesn't take a reconnecting or group call for a new one", async () => {
    ringing({ offers: [row("s1", "offer", { sdp: "v=0", restart: true }), row("s2", "offer", { sdp: "v=0", group: true })] });
    expect((await ask()).data).toEqual([]);
  });

  it("says so when the database fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockAdminClient.mockReturnValue(createFakeSupabase(() => ({ data: null, error: { message: "down" } })).client);
    expect((await GET()).status).toBe(500);
    error.mockRestore();
  });
});
