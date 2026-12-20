import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, filterValue } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
}));

import { COMPANION_ID, COMPANION_NAME, COMPANION_USERNAME } from "@/lib/companion/shared";

import { GET } from "./route";

const search = (q: string) =>
  GET(
    new Request(
      `http://localhost:3000/api/users/search?q=${encodeURIComponent(q)}`,
    ),
  );

const dara = {
  id: "22222222-2222-4222-8222-222222222222",
  username: "dara",
  display_name: "Dara",
  avatar_url: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: "me" });
});

describe("GET /api/users/search", () => {
  it("returns 401 when not authenticated", async () => {
    mockRequireUser.mockResolvedValueOnce(null);

    const response = await search("dara");

    expect(response.status).toBe(401);
  });

  it("returns an empty list for an empty query without querying", async () => {
    const fake = createFakeSupabase(() => ({ data: [], error: null }));
    mockAdminClient.mockReturnValue(fake.client);

    const response = await search("   ");

    expect((await response.json()).data).toEqual([]);
    expect(fake.calls).toHaveLength(0);
  });

  it("searches username and display name, excludes self and removes duplicates", async () => {
    const fake = createFakeSupabase(() => ({ data: [dara], error: null }));
    mockAdminClient.mockReturnValue(fake.client);

    const response = await search("@Dar");
    const result = await response.json();

    expect(result.data).toEqual([
      {
        id: dara.id,
        username: "dara",
        displayName: "Dara",
        avatarUrl: null,
        lastSeenAt: null,
      },
    ]);

    expect(fake.calls).toHaveLength(2);

    for (const call of fake.calls) {
      expect(call.table).toBe("profiles");
      expect(filterValue(call, "neq", "id")).toBe("me");
    }

    expect(filterValue(fake.calls[0], "ilike", "username")).toBe("%Dar%");
    expect(filterValue(fake.calls[1], "ilike", "display_name")).toBe("%Dar%");
  });

  it("escapes LIKE wildcards in the query", async () => {
    const fake = createFakeSupabase(() => ({ data: [], error: null }));
    mockAdminClient.mockReturnValue(fake.client);

    await search("a%_b");

    expect(filterValue(fake.calls[0], "ilike", "username")).toBe("%a\\%\\_b%");
  });

  it("returns 500 when the database fails", async () => {
    const fake = createFakeSupabase(() => ({
      data: null,
      error: { message: "boom" },
    }));
    mockAdminClient.mockReturnValue(fake.client);

    const response = await search("dara");

    expect(response.status).toBe(500);
  });

  it("never lists the AI as a person", async () => {
    const companion = { id: COMPANION_ID, username: COMPANION_USERNAME, display_name: COMPANION_NAME, avatar_url: null };
    const fake = createFakeSupabase(() => ({ data: [companion, dara], error: null }));
    mockAdminClient.mockReturnValue(fake.client);

    const people = (await (await search("AI")).json()).data as { id: string }[];

    expect(people.map((person) => person.id)).toEqual([dara.id]);
  });
});
