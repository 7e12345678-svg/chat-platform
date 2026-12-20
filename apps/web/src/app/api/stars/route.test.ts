import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { GET as SEARCH } from "../search/route";
import { GET, POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";
const M1 = "44444444-4444-4444-8444-444444444444";
const M2 = "55555555-5555-4555-8555-555555555555";

const message = (id: string, conversation: string, extra: Record<string, unknown> = {}) => ({
  id,
  conversation_id: conversation,
  sender_id: DARA,
  content: "hello there",
  image_url: null,
  created_at: "2026-12-20T10:00:00Z",
  deleted_at: null,
  file_name: null,
  voice_duration_ms: null,
  sticker: null,
  gif_url: null,
  has_poll: false,
  call_info: null,
  ...extra,
});

function useDatabase(respond: (query: FakeQuery) => { data: unknown; error: null } | undefined) {
  const fake = createFakeSupabase((query) => {
    const answer = respond(query);
    if (answer) return answer;
    if (query.table === "conversation_members" && query.single) return { data: { role: "member" }, error: null };
    if (query.table === "conversation_members") return { data: [{ conversation_id: "c1" }], error: null };
    if (query.table === "profiles") return { data: [{ id: DARA, display_name: "Dara", username: "dara" }], error: null };
    return { data: null, error: null };
  });
  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("/api/stars", () => {
  it("lists starred messages newest star first, skipping chats I left", async () => {
    useDatabase((query) => {
      if (query.table === "starred_messages") {
        return {
          data: [
            { message_id: M2, created_at: "2026-12-20T12:00:00Z" },
            { message_id: M1, created_at: "2026-12-20T11:00:00Z" },
          ],
          error: null,
        };
      }
      if (query.table === "messages") {
        return { data: [message(M1, "c1"), message(M2, "left-chat")], error: null };
      }
      return undefined;
    });

    const body = await (await GET()).json();

    expect(body.data).toEqual([
      expect.objectContaining({
        messageId: M1,
        conversationId: "c1",
        senderName: "Dara",
        isMine: false,
        text: "hello there",
        starredAt: "2026-12-20T11:00:00Z",
      }),
    ]);
  });

  it("stars only messages of my chats", async () => {
    useDatabase((query) => {
      if (query.table === "messages") return { data: { id: M1, conversation_id: "c9", deleted_at: null }, error: null };
      if (query.table === "conversation_members" && query.single) return { data: null, error: null };
      return undefined;
    });

    const request = new Request("http://localhost/api/stars", {
      method: "POST",
      body: JSON.stringify({ messageId: M1, starred: true }),
    });

    expect((await POST(request)).status).toBe(403);
  });

  it("unstars without loading the message", async () => {
    const fake = useDatabase(() => undefined);

    const response = await POST(
      new Request("http://localhost/api/stars", { method: "POST", body: JSON.stringify({ messageId: M1, starred: false }) }),
    );

    expect(response.status).toBe(200);
    expect(fake.calls.map((call) => [call.table, call.operation])).toEqual([["starred_messages", "delete"]]);
  });
});

describe("GET /api/search", () => {
  it("searches text messages in my chats with escaped wildcards", async () => {
    const fake = useDatabase((query) =>
      query.table === "messages" ? { data: [message(M1, "c1")], error: null } : undefined,
    );

    const response = await SEARCH(new Request("http://localhost/api/search?q=50%25_off"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data[0]).toMatchObject({ messageId: M1, senderName: "Dara" });

    const search = fake.calls.find((call) => call.table === "messages")!;
    expect(search.filters).toContainEqual(["in", "conversation_id", ["c1"]]);
    expect(search.filters).toContainEqual(["ilike", "content", "%50\\%\\_off%"]);
    expect(search.filters).toContainEqual(["is", "deleted_at", null]);
  });

  it("needs at least 2 characters and never searches chats I'm not in", async () => {
    const fake = useDatabase(() => undefined);

    expect((await SEARCH(new Request("http://localhost/api/search?q=a"))).status).toBe(400);

    const body = await (await SEARCH(new Request("http://localhost/api/search?q=hello&conversationId=other"))).json();
    expect(body.data).toEqual([]);
    expect(fake.calls.some((call) => call.table === "messages")).toBe(false);
  });
});
