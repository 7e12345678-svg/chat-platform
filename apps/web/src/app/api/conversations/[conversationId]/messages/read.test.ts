import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, filterValue, type FakeResult } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { PATCH } from "./route";

function setUp(members: FakeResult = { data: [{ conversation_id: "c1" }], error: null }) {
  const fake = createFakeSupabase((query) => {
    if (query.table === "messages") return { data: [{ id: "m1", status: "read" }], error: null };
    if (query.operation === "update") return members;
    return { data: { conversation_id: "c1", role: "member" }, error: null };
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const patch = (body: object) =>
  PATCH(new Request("http://x/api/conversations/c1/messages", { method: "PATCH", body: JSON.stringify(body) }), {
    params: Promise.resolve({ conversationId: "c1" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: "u1", email: "u1@example.com" });
});

describe("PATCH /api/conversations/[conversationId]/messages: read", () => {
  const lastRead = (fake: ReturnType<typeof setUp>) =>
    fake.calls.filter((query) => query.table === "conversation_members" && query.operation === "update");

  it("also moves my last read time, so one request is enough", async () => {
    const fake = setUp();

    const response = await patch({ messageIds: ["m1"] });
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual([{ id: "m1", status: "read" }]);

    const [update] = lastRead(fake);
    expect(Date.parse((update.payload as { last_read_at: string }).last_read_at)).toBeGreaterThan(Date.now() - 5000);
    expect(filterValue(update, "eq", "conversation_id")).toBe("c1");
    expect(filterValue(update, "eq", "user_id")).toBe("u1");
  });

  it("leaves it alone when messages only reached my device", async () => {
    const fake = setUp();
    await patch({ messageIds: ["m1"], status: "delivered" });
    expect(lastRead(fake)).toEqual([]);
  });

  it("still answers when only the last read time couldn't be saved", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    setUp({ data: null, error: { message: "down" } });
    expect((await patch({ messageIds: ["m1"] })).status).toBe(200);
    error.mockRestore();
  });
});
