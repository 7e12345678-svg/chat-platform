import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
}));

import { DELETE } from "./[userId]/route";
import { POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

function useDatabase(profileExists = true) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "profiles") {
      return { data: profileExists ? { id: OTHER } : null, error: null };
    }

    return { data: null, error: null };
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const post = (body: unknown) =>
  POST(
    new Request("http://localhost:3000/api/blocks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST /api/blocks", () => {
  it("returns 401 when not signed in", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await post({ userId: OTHER })).status).toBe(401);
  });

  it("rejects blocking yourself", async () => {
    useDatabase();
    expect((await post({ userId: ME })).status).toBe(400);
  });

  it("returns 404 for an unknown user", async () => {
    useDatabase(false);
    expect((await post({ userId: OTHER })).status).toBe(404);
  });

  it("saves the block and removes any friendship", async () => {
    const fake = useDatabase();

    const response = await post({ userId: OTHER });

    expect(response.status).toBe(200);

    const upsert = fake.calls.find((call) => call.table === "blocks");
    expect(upsert?.operation).toBe("upsert");
    expect(upsert?.payload).toEqual({ blocker_id: ME, blocked_id: OTHER });

    expect(
      fake.calls.some(
        (call) => call.table === "friend_requests" && call.operation === "delete",
      ),
    ).toBe(true);
  });
});

describe("DELETE /api/blocks/[userId]", () => {
  it("removes only my own block", async () => {
    const fake = useDatabase();

    const response = await DELETE(
      new Request("http://localhost:3000/api/blocks/x", { method: "DELETE" }),
      { params: Promise.resolve({ userId: OTHER }) },
    );

    expect(response.status).toBe(200);

    const remove = fake.calls.find((call) => call.table === "blocks");
    expect(remove?.operation).toBe("delete");
    expect(remove?.filters).toEqual(
      expect.arrayContaining([
        ["eq", "blocker_id", ME],
        ["eq", "blocked_id", OTHER],
      ]),
    );
  });
});
