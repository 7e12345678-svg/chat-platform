import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";
const M1 = "44444444-4444-4444-8444-444444444444";
const P1 = "55555555-5555-4555-8555-555555555555";

function useDatabase(
  options: {
    member?: boolean;
    senderId?: string;
    insertError?: { message: string; code?: string };
    postVisibility?: string;
  } = {},
) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "messages") {
      return {
        data: {
          id: M1,
          conversation_id: "c1",
          sender_id: options.senderId ?? DARA,
          content: "buy cheap stuff",
          image_url: null,
          created_at: "2026-12-20T10:00:00Z",
          deleted_at: null,
          file_name: null,
          voice_duration_ms: null,
          sticker: null,
          gif_url: null,
          has_poll: false,
          call_info: null,
        },
        error: null,
      };
    }
    if (query.table === "conversation_members") {
      return { data: options.member === false ? null : { role: "member" }, error: null };
    }
    if (query.table === "profiles") return { data: { id: DARA }, error: null };
    if (query.table === "posts") {
      return {
        data: { id: P1, user_id: DARA, caption: "spammy post", media: [], visibility: options.postVisibility ?? "public" },
        error: null,
      };
    }
    if (query.table === "reports") return { data: null, error: options.insertError ?? null };
    return { data: null, error: null };
  });
  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const report = (body: unknown) =>
  POST(new Request("http://localhost/api/reports", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST /api/reports", () => {
  it("saves a message report with a copy of the text", async () => {
    const fake = useDatabase();

    const response = await report({ reason: "spam", messageId: M1, details: "  scam link " });

    expect(response.status).toBe(201);
    expect(fake.calls.find((call) => call.table === "reports")!.payload).toEqual({
      reporter_id: ME,
      target_user_id: DARA,
      message_id: M1,
      post_id: null,
      conversation_id: "c1",
      reason: "spam",
      details: "scam link",
      message_snapshot: "buy cheap stuff",
    });
  });

  it("rejects bad reasons, missing targets, other people's chats and myself", async () => {
    useDatabase();
    expect((await report({ reason: "boring", messageId: M1 })).status).toBe(400);
    expect((await report({ reason: "spam" })).status).toBe(400);
    expect((await report({ reason: "spam", userId: ME })).status).toBe(400);

    useDatabase({ member: false });
    expect((await report({ reason: "spam", messageId: M1 })).status).toBe(403);

    useDatabase({ senderId: ME });
    expect((await report({ reason: "spam", messageId: M1 })).status).toBe(400);
  });

  it("treats a repeated open report as done", async () => {
    useDatabase({ insertError: { message: "duplicate", code: "23505" } });
    expect((await report({ reason: "harassment", userId: DARA })).status).toBe(201);
  });

  it("is rate limited", async () => {
    useDatabase();
    for (let i = 0; i < 10; i += 1) await report({ reason: "spam", userId: DARA });
    expect((await report({ reason: "spam", userId: DARA })).status).toBe(429);
  });

  it("reports a post I can see, keeping its caption", async () => {
    const fake = useDatabase();

    const response = await report({ reason: "spam", postId: P1 });

    expect(response.status).toBe(201);
    expect(fake.calls.find((call) => call.table === "reports")!.payload).toMatchObject({
      target_user_id: DARA,
      post_id: P1,
      message_id: null,
      message_snapshot: "spammy post",
    });
  });

  it("can't report a post I can't see", async () => {
    useDatabase({ postVisibility: "friends" });
    expect((await report({ reason: "spam", postId: P1 })).status).toBe(404);
  });
});
