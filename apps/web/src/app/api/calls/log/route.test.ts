// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const CALL = "44444444-4444-4444-8444-444444444444";

function useDatabase({ kind = "direct", existing = false } = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    switch (query.table) {
      case "conversation_members":
        return { data: { conversation_id: "d1", role: "member" }, error: null };
      case "conversations":
        return { data: { kind }, error: null };
      case "messages":
        if (query.operation === "insert") {
          return {
            data: {
              id: "m1",
              conversation_id: "d1",
              sender_id: ME,
              content: "📞 Voice call · 1m 0s",
              image_url: null,
              status: "sent",
              created_at: "2026-12-20T10:00:00Z",
              call_info: (query.payload as { call_info: unknown }).call_info,
            },
            error: null,
          };
        }
        return { data: existing ? { id: "old" } : null, error: null };
      default:
        return { data: null, error: null };
    }
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const post = (body: unknown) =>
  POST(new Request("http://x/api/calls/log", { method: "POST", body: JSON.stringify(body) }));

const valid = { conversationId: "d1", callId: CALL, video: false, status: "ended", durationMs: 60_000 };

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST /api/calls/log", () => {
  it("writes the call into the chat", async () => {
    const fake = useDatabase();
    const response = await post(valid);

    expect(response.status).toBe(201);
    const insert = fake.calls.find((call) => call.operation === "insert");
    expect(insert?.payload).toMatchObject({
      content: "📞 Voice call · 1m 0s",
      call_info: { callId: CALL, status: "ended", durationMs: 60_000, group: false },
    });

    const body = await response.json();
    expect(body.data).toMatchObject({ text: "", callInfo: { status: "ended" } });
  });

  it("logs each call only once", async () => {
    const fake = useDatabase({ existing: true });
    expect((await post(valid)).status).toBe(200);
    expect(fake.calls.some((call) => call.operation === "insert")).toBe(false);
  });

  it("validates input and conversation kind", async () => {
    useDatabase();
    expect((await post({ ...valid, status: "ongoing" })).status).toBe(400);

    useDatabase({ kind: "group" });
    expect((await post(valid)).status).toBe(400);
  });
});
