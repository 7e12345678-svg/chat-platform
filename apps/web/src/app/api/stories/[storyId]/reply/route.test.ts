// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));
vi.mock("@/lib/push", () => ({ schedulePush: vi.fn(), notifyNewMessage: vi.fn() }));

import { POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const FRIEND = "22222222-2222-4222-8222-222222222222";
const STORY = "66666666-6666-4666-8666-666666666666";

interface State {
  ownerId?: string;
  friends?: boolean;
  hiddenFromMe?: boolean;
  expired?: boolean;
  existingConversation?: boolean;
}

function useDatabase(state: State = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    switch (query.table) {
      case "stories":
        if (query.single) {
          return {
            data: {
              id: STORY,
              user_id: state.ownerId ?? FRIEND,
              kind: "text",
              image_path: null,
              text: "Beach day",
              background: "ocean",
              created_at: "2026-12-20T08:00:00Z",
              expires_at: state.expired ? "2020-01-01T00:00:00Z" : "2999-01-01T00:00:00Z",
            },
            error: null,
          };
        }
        return { data: [{ id: STORY, image_path: null }], error: null };
      case "friend_requests":
        return { data: state.friends === false ? [] : [{ requester_id: ME, addressee_id: FRIEND }], error: null };
      case "blocks":
        return { data: [], error: null };
      case "story_hidden":
        return { data: state.hiddenFromMe ? [{ owner_id: FRIEND }] : [], error: null };
      case "profiles":
        return { data: { display_name: "Friend" }, error: null };
      case "conversations":
        return { data: state.existingConversation === false ? null : { id: "dm-1" }, error: null };
      case "messages":
        return {
          data: {
            id: "77777777-7777-4777-8777-777777777777",
            conversation_id: "dm-1",
            sender_id: ME,
            content: (query.payload as { content: string }).content,
            image_url: null,
            status: "sent",
            created_at: "2026-12-20T10:00:00Z",
            story_ref: (query.payload as { story_ref: unknown }).story_ref,
          },
          error: null,
        };
      default:
        return { data: null, error: null };
    }
  });
  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const reply = (body: unknown) =>
  POST(new Request("http://localhost/api/stories/x/reply", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ storyId: STORY }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST /api/stories/[storyId]/reply", () => {
  it("sends a reply as a direct message with a copy of the story", async () => {
    const fake = useDatabase();

    const response = await reply({ text: "  Looks fun! " });
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data.conversationId).toBe("dm-1");
    expect(body.data.message.text).toBe("Looks fun!");
    expect(body.data.message.storyRef).toEqual({
      storyId: STORY,
      ownerId: FRIEND,
      kind: "text",
      text: "Beach day",
      background: "ocean",
      imageUrl: null,
      expired: false,
    });

    const insert = fake.calls.find((call) => call.table === "messages" && call.operation === "insert")!;
    expect(insert.payload).toMatchObject({ conversation_id: "dm-1", sender_id: ME, content: "Looks fun!" });
    expect(fake.calls.some((call) => call.table === "story_reactions")).toBe(false);
  });

  it("saves a quick reaction and creates the chat if needed", async () => {
    const fake = useDatabase({ existingConversation: false });

    const response = await reply({ emoji: "🔥" });

    expect(response.status).toBe(201);
    expect(fake.calls.find((call) => call.table === "story_reactions")!.payload).toMatchObject({
      story_id: STORY,
      user_id: ME,
      emoji: "🔥",
    });
    expect(fake.calls.some((call) => call.table === "conversations" && call.operation === "insert")).toBe(true);
    const insert = fake.calls.find((call) => call.table === "messages")!;
    expect((insert.payload as { story_ref: { reaction: string } }).story_ref.reaction).toBe("🔥");
  });

  it("refuses unknown emoji, my own story, expired, hidden and non-friend stories", async () => {
    useDatabase();
    expect((await reply({ emoji: "💩" })).status).toBe(400);
    expect((await reply({ text: "   " })).status).toBe(400);

    useDatabase({ ownerId: ME });
    expect((await reply({ text: "hi" })).status).toBe(400);

    useDatabase({ expired: true });
    expect((await reply({ text: "hi" })).status).toBe(404);

    useDatabase({ hiddenFromMe: true });
    expect((await reply({ text: "hi" })).status).toBe(404);

    useDatabase({ friends: false });
    expect((await reply({ text: "hi" })).status).toBe(404);
  });
});
