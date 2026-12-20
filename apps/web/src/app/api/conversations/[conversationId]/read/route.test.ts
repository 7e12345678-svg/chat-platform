import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, filterValue } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { POST } from "./route";

const context = { params: Promise.resolve({ conversationId: "c1" }) };
const request = () => new Request("http://x/api/conversations/c1/read", { method: "POST" });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: "u1", email: "u1@example.com" });
});

describe("POST /api/conversations/[conversationId]/read", () => {
  it("updates only my own membership row", async () => {
    const fake = createFakeSupabase(() => ({ data: [{ conversation_id: "c1" }], error: null }));
    mockAdminClient.mockReturnValue(fake.client);

    const response = await POST(request(), context);

    expect(response.status).toBe(200);
    expect(fake.calls[0]).toMatchObject({ table: "conversation_members", operation: "update" });
    expect(filterValue(fake.calls[0], "eq", "user_id")).toBe("u1");
    expect(filterValue(fake.calls[0], "eq", "conversation_id")).toBe("c1");
  });

  it("returns 403 when I am not a member", async () => {
    mockAdminClient.mockReturnValue(createFakeSupabase(() => ({ data: [], error: null })).client);

    expect((await POST(request(), context)).status).toBe(403);
  });

  it("returns 401 when signed out", async () => {
    mockRequireUser.mockResolvedValueOnce(null);

    expect((await POST(request(), context)).status).toBe(401);
  });
});
