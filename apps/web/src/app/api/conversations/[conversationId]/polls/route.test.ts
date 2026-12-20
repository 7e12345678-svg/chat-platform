// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { POST as VOTE } from "./[pollId]/route";
import { POST as CREATE } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const POLL_ID = "33333333-3333-4333-8333-333333333333";
const MESSAGE_ID = "44444444-4444-4444-8444-444444444444";
const CONVERSATION = "group-1";

const messageRow = {
  id: MESSAGE_ID,
  conversation_id: CONVERSATION,
  sender_id: ME,
  content: "📊 Lunch?",
  image_url: null,
  status: "sent",
  created_at: "2026-12-20T10:00:00Z",
  has_poll: true,
};

interface Setup {
  member?: boolean;
  role?: "owner" | "member";
  kind?: "group" | "direct";
  poll?: Record<string, unknown> | null;
}

function useDatabase({ member = true, role = "member", kind = "group", poll }: Setup = {}) {
  const pollRow =
    poll === undefined
      ? {
          id: POLL_ID,
          message_id: MESSAGE_ID,
          question: "Lunch?",
          options: [
            { id: "o1", text: "Pizza" },
            { id: "o2", text: "Rice" },
          ],
          allow_multiple: false,
          closed_at: null,
          created_by: OTHER,
        }
      : poll;

  const fake = createFakeSupabase((query: FakeQuery) => {
    switch (query.table) {
      case "conversation_members":
        return { data: member ? { conversation_id: CONVERSATION, role } : null, error: null };
      case "conversations":
        return { data: { kind }, error: null };
      case "messages":
        return { data: messageRow, error: null };
      case "polls":
        if (query.operation !== "select") return { data: null, error: null };
        // loadPolls uses .in(); the vote route uses .maybeSingle()
        return { data: query.single ? pollRow : pollRow ? [pollRow] : [], error: null };
      case "poll_votes":
        if (query.operation === "select") {
          return { data: [{ poll_id: POLL_ID, user_id: ME, option_id: "o2" }], error: null };
        }
        return { data: null, error: null };
      default:
        return { data: null, error: null };
    }
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const request = (body: unknown) =>
  new Request("http://localhost:3000/api/x", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const create = (body: unknown) =>
  CREATE(request(body), { params: Promise.resolve({ conversationId: CONVERSATION }) });

const vote = (body: unknown, pollId = POLL_ID) =>
  VOTE(request(body), { params: Promise.resolve({ conversationId: CONVERSATION, pollId }) });

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST .../polls (create)", () => {
  it("returns 401 when not signed in", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await create({})).status).toBe(401);
  });

  it("validates the poll", async () => {
    useDatabase();
    expect((await create({ question: "Q", options: ["only one"] })).status).toBe(400);
    expect((await create({ question: "Q", options: ["Same", "same"] })).status).toBe(400);
    expect((await create({ question: "", options: ["a", "b"] })).status).toBe(400);
  });

  it("rejects non-members and direct chats", async () => {
    useDatabase({ member: false });
    expect((await create({ question: "Q", options: ["a", "b"] })).status).toBe(403);

    useDatabase({ kind: "direct" });
    expect((await create({ question: "Q", options: ["a", "b"] })).status).toBe(400);
  });

  it("creates the message and the poll", async () => {
    const fake = useDatabase();

    const response = await create({ question: " Lunch? ", options: ["Pizza", "Rice"], allowMultiple: true });
    expect(response.status).toBe(201);

    const message = fake.calls.find((call) => call.table === "messages" && call.operation === "insert");
    expect(message?.payload).toMatchObject({ content: "📊 Lunch?", has_poll: true, sender_id: ME });

    const poll = fake.calls.find((call) => call.table === "polls" && call.operation === "insert");
    expect(poll?.payload).toMatchObject({
      question: "Lunch?",
      options: [
        { id: "o1", text: "Pizza" },
        { id: "o2", text: "Rice" },
      ],
      allow_multiple: true,
      created_by: ME,
    });

    const body = await response.json();
    expect(body.data).toMatchObject({ id: MESSAGE_ID, text: "", summary: "📊 Lunch?" });
    expect(body.data.poll).toMatchObject({ id: POLL_ID, myVotes: ["o2"], totalVoters: 1 });
  });
});

describe("POST .../polls/[pollId] (vote / close)", () => {
  it("replaces my votes and touches the message", async () => {
    const fake = useDatabase();

    const response = await vote({ optionIds: ["o1"] });
    expect(response.status).toBe(200);

    const cleared = fake.calls.find((call) => call.table === "poll_votes" && call.operation === "delete");
    expect(cleared?.filters).toContainEqual(["eq", "user_id", ME]);

    const inserted = fake.calls.find((call) => call.table === "poll_votes" && call.operation === "insert");
    expect(inserted?.payload).toEqual([{ poll_id: POLL_ID, user_id: ME, option_id: "o1" }]);

    const touched = fake.calls.find((call) => call.table === "messages" && call.operation === "update");
    expect(touched?.filters).toContainEqual(["eq", "id", MESSAGE_ID]);
  });

  it("allows removing my vote", async () => {
    const fake = useDatabase();
    expect((await vote({ optionIds: [] })).status).toBe(200);
    expect(fake.calls.some((call) => call.table === "poll_votes" && call.operation === "insert")).toBe(false);
  });

  it("rejects unknown options and several choices on a single-choice poll", async () => {
    useDatabase();
    expect((await vote({ optionIds: ["nope"] })).status).toBe(400);
    expect((await vote({ optionIds: ["o1", "o2"] })).status).toBe(400);
  });

  it("returns 404 for a poll of another conversation", async () => {
    useDatabase({ poll: null });
    expect((await vote({ optionIds: ["o1"] })).status).toBe(404);
  });

  it("refuses votes on a closed poll", async () => {
    useDatabase({
      poll: { id: POLL_ID, message_id: MESSAGE_ID, options: [], allow_multiple: false, closed_at: "2026-12-20", created_by: ME },
    });
    expect((await vote({ optionIds: ["o1"] })).status).toBe(409);
  });

  it("lets only the creator or the group owner close it", async () => {
    useDatabase();
    expect((await vote({ close: true })).status).toBe(403);

    const fake = useDatabase({ role: "owner" });
    expect((await vote({ close: true })).status).toBe(200);
    const closed = fake.calls.find((call) => call.table === "polls" && call.operation === "update");
    expect(closed?.payload).toMatchObject({ closed_at: expect.any(String) });
  });
});
