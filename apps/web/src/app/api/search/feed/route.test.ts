// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetCache } from "@/lib/cache";
import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, filterValue, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { GET as SUGGESTIONS } from "../../users/suggestions/route";
import { GET as SEARCH } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const FRIEND_A = "22222222-2222-4222-8222-222222222222";
const FRIEND_B = "33333333-3333-4333-8333-333333333333";
const SOK = "44444444-4444-4444-8444-444444444444"; // friend of A and B
const VANNA = "55555555-5555-4555-8555-555555555555"; // friend of A
const FAN = "66666666-6666-4666-8666-666666666666"; // follows me
const BLOCKED = "77777777-7777-4777-8777-777777777777"; // friend of A, blocked
const FOLLOWED = "88888888-8888-4888-8888-888888888888"; // friend of B, I follow

const names: Record<string, string> = {
  [ME]: "me",
  [FRIEND_A]: "anna",
  [FRIEND_B]: "bona",
  [SOK]: "sok",
  [VANNA]: "vanna",
  [FAN]: "fan",
  [BLOCKED]: "blocked",
  [FOLLOWED]: "followed",
};

const profileRow = (id: string) => ({ id, username: names[id], display_name: names[id].toUpperCase(), avatar_url: null });

/** Accepted friendships. */
const FRIENDSHIPS: [string, string][] = [
  [ME, FRIEND_A],
  [FRIEND_B, ME],
  [FRIEND_A, SOK],
  [SOK, FRIEND_B],
  [FRIEND_A, VANNA],
  [FRIEND_A, BLOCKED],
  [FOLLOWED, FRIEND_B],
];

function useDatabase({ friendships = FRIENDSHIPS, pending = [] as [string, string][], active = [] as string[], fans = [FAN, FRIEND_A] } = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    switch (query.table) {
      case "blocks":
        return { data: query.columns === "blocked_id" ? [{ blocked_id: BLOCKED }] : [], error: null };
      case "friend_requests": {
        const or = String(filterValue(query, "or", "") ?? "");
        if (filterValue(query, "eq", "status") === "pending") {
          return { data: pending.map(([requester_id, addressee_id]) => ({ requester_id, addressee_id })), error: null };
        }
        // getFriendIds(me): my own friendships only.
        const rows = or.includes(`requester_id.eq.${ME}`)
          ? friendships.filter((pair) => pair.includes(ME))
          : friendships;
        return { data: rows.map(([requester_id, addressee_id]) => ({ requester_id, addressee_id })), error: null };
      }
      case "follows":
        if (filterValue(query, "eq", "follower_id") === ME) {
          return { data: [{ followee_id: FOLLOWED }], error: null };
        }
        if (filterValue(query, "eq", "followee_id") === ME) {
          return { data: fans.map((follower_id) => ({ follower_id })), error: null };
        }
        return { data: [], error: null };
      case "profiles": {
        // The "recently active" fallback.
        if (query.filters.some(([method, column]) => method === "not:is" && column === "last_seen_at")) {
          return { data: active.map((id) => ({ id })), error: null };
        }
        const ids = filterValue(query, "in", "id") as string[] | undefined;
        const pattern = String(filterValue(query, "ilike", "username") ?? filterValue(query, "ilike", "display_name") ?? "");
        const all = Object.keys(names).filter((id) => id !== ME);
        const matched = ids ?? all.filter((id) => pattern && names[id].includes(pattern.replace(/%/g, "").toLowerCase()));
        return { data: matched.map(profileRow), error: null };
      }
      case "rpc:search_hashtags":
        return { data: [{ tag: "angkor", post_count: "12" }, { tag: "angkorwat", post_count: 3 }], error: null };
      default:
        return { data: null, error: null };
    }
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const search = (q: string) => SEARCH(new Request(`http://localhost/api/search/feed?q=${encodeURIComponent(q)}`));

beforeEach(() => {
  resetCache();
  resetRateLimits();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("GET /api/search/feed", () => {
  it("finds people (with follow state) and hashtags", async () => {
    const fake = useDatabase();
    const body = await (await search("vanna")).json();

    expect(body.data.people).toEqual([
      expect.objectContaining({ id: VANNA, username: "vanna", isFollowing: false, followsMe: false }),
    ]);
    expect(body.data.tags).toEqual([
      { tag: "angkor", postCount: 12 },
      { tag: "angkorwat", postCount: 3 },
    ]);
    expect(fake.calls.find((call) => call.table === "rpc:search_hashtags")?.payload).toEqual({ p_prefix: "vanna", p_limit: 8 });
  });

  it("never shows blocked people", async () => {
    useDatabase();
    const body = await (await search("blocked")).json();
    expect(body.data.people).toEqual([]);
  });

  it("#text searches hashtags only, @text people only", async () => {
    let fake = useDatabase();
    const tags = await (await search("#Angk")).json();

    expect(tags.data.people).toEqual([]);
    expect(fake.calls.some((call) => call.table === "profiles")).toBe(false);
    expect(fake.calls.find((call) => call.table === "rpc:search_hashtags")?.payload).toMatchObject({ p_prefix: "angk" });

    fake = useDatabase();
    const people = await (await search("@sok")).json();

    expect(people.data.people).toEqual([expect.objectContaining({ id: SOK })]);
    expect(people.data.tags).toEqual([]);
    expect(fake.calls.some((call) => call.table === "rpc:search_hashtags")).toBe(false);
  });

  it("nothing typed: popular hashtags", async () => {
    const fake = useDatabase();
    const body = await (await search("")).json();

    expect(body.data.people).toEqual([]);
    expect(body.data.tags).toHaveLength(2);
    expect(fake.calls.find((call) => call.table === "rpc:search_hashtags")?.payload).toMatchObject({ p_prefix: "" });
  });

  it("popular hashtags are counted once, not on every visit", async () => {
    const fake = useDatabase();
    const counted = () => fake.calls.filter((call) => call.table === "rpc:search_hashtags").length;

    const first = await (await search("")).json();
    const second = await (await search("")).json();
    expect(second).toEqual(first);
    expect(counted()).toBe(1);

    // What someone types is always looked up.
    await search("#ang");
    await search("#ang");
    expect(counted()).toBe(3);
  });

  it("popular hashtags come back as soon as the database does", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockAdminClient.mockReturnValue(createFakeSupabase(() => ({ data: null, error: { message: "away" } })).client);
    expect((await (await search("")).json()).data.tags).toEqual([]);

    useDatabase();
    expect((await (await search("")).json()).data.tags).toHaveLength(2);
    error.mockRestore();
  });

  it("needs a signed-in user", async () => {
    mockRequireUser.mockResolvedValue(null);
    expect((await search("x")).status).toBe(401);
  });
});

describe("GET /api/users/suggestions", () => {
  it("friends of friends by friends in common, then people who follow me", async () => {
    useDatabase();
    const body = await (await SUGGESTIONS()).json();
    const ids = body.data.map((person: { id: string }) => person.id);

    // Not me, my friends, someone I follow or someone blocked.
    expect(ids).toEqual([SOK, VANNA, FAN]);
    expect(body.data[0]).toMatchObject({ username: "sok", mutualCount: 2, isFollowing: false });
    expect(body.data[1]).toMatchObject({ mutualCount: 1 });
    expect(body.data[2]).toMatchObject({ mutualCount: 0, followsMe: true });
  });

  it("a new user with no friends sees recently active people", async () => {
    const fake = useDatabase({
      friendships: [],
      fans: [],
      pending: [[ME, VANNA], [FAN, ME]],
      active: [ME, SOK, BLOCKED, VANNA, FAN, FOLLOWED, FRIEND_A],
    });
    const body = await (await SUGGESTIONS()).json();

    // Not me, blocked, followed, or with a request already waiting.
    expect(body.data.map((person: { id: string }) => person.id)).toEqual([SOK, FRIEND_A]);

    const active = fake.calls.find((call) => call.filters.some(([method]) => method === "not:is"))!;
    expect(active.filters).toContainEqual(["not:is", "last_seen_at", null]);
    expect(active.filters).toContainEqual(["is", "banned_at", null]);
  });

  it("people I have in common come before active people", async () => {
    useDatabase({ active: [FRIEND_A, FAN, SOK] });
    const body = await (await SUGGESTIONS()).json();
    expect(body.data.map((person: { id: string }) => person.id)).toEqual([SOK, VANNA, FAN]);
  });

  it("needs a signed-in user", async () => {
    mockRequireUser.mockResolvedValue(null);
    expect((await SUGGESTIONS()).status).toBe(401);
  });
});
