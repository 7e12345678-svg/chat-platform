import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeResult } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
}));

import { GET, PATCH } from "./route";

const row = {
  id: "me",
  username: "sopheak",
  display_name: "Sopheak",
  avatar_url: null,
};

function useDatabase(result: FakeResult) {
  const fake = createFakeSupabase(() => result);
  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const patch = (body: unknown) =>
  PATCH(
    new Request("http://localhost:3000/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: "me" });
});

describe("GET /api/profile", () => {
  it("returns 401 when not authenticated", async () => {
    mockRequireUser.mockResolvedValueOnce(null);

    expect((await GET()).status).toBe(401);
  });

  it("returns the signed-in user's profile", async () => {
    useDatabase({ data: row, error: null });

    const response = await GET();

    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({
      id: "me",
      username: "sopheak",
      displayName: "Sopheak",
      avatarUrl: null,
      lastSeenAt: null,
      messagePrivacy: "everyone",
    });
  });

  it("returns 404 when the profile does not exist yet", async () => {
    useDatabase({ data: null, error: null });

    expect((await GET()).status).toBe(404);
  });
});

describe("PATCH /api/profile", () => {
  it("rejects an unknown message privacy value", async () => {
    const response = await patch({ messagePrivacy: "nobody" });

    expect(response.status).toBe(400);
  });

  it("rejects an invalid username", async () => {
    const fake = useDatabase({ data: row, error: null });

    const response = await patch({ username: "No Spaces!" });

    expect(response.status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });

  it("returns 409 when the username is taken", async () => {
    useDatabase({ data: null, error: { message: "dup", code: "23505" } });

    const response = await patch({ username: "dara" });

    expect(response.status).toBe(409);
  });

  it("updates the display name and lower-cases the username", async () => {
    const fake = useDatabase({
      data: { ...row, display_name: "New Name", username: "new_name" },
      error: null,
    });

    const response = await patch({ displayName: " New Name ", username: "New_Name" });

    expect(response.status).toBe(200);
    expect(fake.calls[0].payload).toMatchObject({
      display_name: "New Name",
      username: "new_name",
    });
  });

  it("rejects an empty update", async () => {
    useDatabase({ data: row, error: null });

    expect((await patch({})).status).toBe(400);
  });
});
