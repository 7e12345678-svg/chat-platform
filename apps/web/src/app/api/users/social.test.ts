// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, filterValue, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { GET as GET_ACTIVITY, POST as READ_ACTIVITY } from "../activity/route";
import { POST as FOLLOW } from "./[userId]/follow/route";
import { GET as GET_PROFILE } from "./[userId]/profile/route";

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";
const BLOCKED = "33333333-3333-4333-8333-333333333333";
const POST_ID = "44444444-4444-4444-8444-444444444444";
const COMMENT_ID = "55555555-5555-4555-8555-555555555555";

const profileRow = (id: string, extra: object = {}) => ({
  id,
  username: id === DARA ? "dara" : `user${id[0]}`,
  display_name: id === DARA ? "Dara" : `User ${id[0]}`,
  avatar_url: null,
  ...extra,
});

interface Setup {
  /** Rows returned by activity_notifications selects. */
  activity?: Record<string, unknown>[];
  following?: string[];
  missing?: boolean;
}

function useDatabase({ activity = [], following = [], missing = false }: Setup = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    switch (query.table) {
      case "blocks":
        return {
          data: query.columns === "blocked_id" ? [{ blocked_id: BLOCKED }] : [],
          error: null,
        };
      case "profiles": {
        if (missing) return { data: null, error: null };
        if (query.single === "maybeSingle") {
          const id = filterValue(query, "eq", "id");
          const username = filterValue(query, "eq", "username");
          const target = id ?? (username === "dara" ? DARA : null);
          return { data: target ? profileRow(target as string, { bio: "Hi there", cover_url: null }) : null, error: null };
        }
        return { data: [DARA, BLOCKED].map((id) => profileRow(id)), error: null };
      }
      case "friend_requests":
        return { data: [], error: null, count: 4 };
      case "follows":
        if (query.operation !== "select") return { data: null, error: null };
        if (query.options) {
          // Counts: followers of Dara = 10, Dara follows 3, Dara follows me.
          if (filterValue(query, "eq", "followee_id") === ME) return { data: null, error: null, count: 1 };
          return { data: null, error: null, count: filterValue(query, "eq", "followee_id") ? 10 : 3 };
        }
        return { data: following.map((id) => ({ followee_id: id })), error: null };
      case "posts":
        if (query.options) return { data: null, error: null, count: 6 };
        return {
          data: [{ id: POST_ID, caption: "Angkor at dawn", media: [{ kind: "video", path: "a/v.mp4", poster: "a/p.jpg" }] }],
          error: null,
        };
      case "post_comments":
        return { data: [{ id: COMMENT_ID, content: "So pretty!" }], error: null };
      case "activity_notifications":
        return { data: query.operation === "select" ? activity : null, error: null };
      default:
        return { data: null, error: null };
    }
  });

  const client = Object.assign(fake.client, {
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map((path) => ({ path, signedUrl: `https://storage.test/read/${path}` })),
          error: null,
        }),
      }),
    },
  });

  mockAdminClient.mockReturnValue(client);
  return fake;
}

const follow = (userId: string, body: unknown) =>
  FOLLOW(new Request("http://localhost", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ userId }),
  });

const profile = (userId: string) =>
  GET_PROFILE(new Request("http://localhost"), { params: Promise.resolve({ userId }) });

beforeEach(() => {
  resetRateLimits();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST /api/users/[userId]/follow", () => {
  it("follows someone and tells them", async () => {
    const fake = useDatabase();
    const response = await follow(DARA, { following: true });

    expect(await response.json()).toEqual({ success: true, data: { following: true, followerCount: 10 } });
    expect(fake.calls.find((call) => call.table === "follows" && call.operation === "upsert")?.payload).toEqual({
      follower_id: ME,
      followee_id: DARA,
    });
    expect(
      fake.calls.find((call) => call.table === "activity_notifications" && call.operation === "insert")?.payload,
    ).toEqual([expect.objectContaining({ user_id: DARA, actor_id: ME, kind: "follow", post_id: null })]);
  });

  it("unfollows and takes the notice back", async () => {
    const fake = useDatabase();
    await follow(DARA, { following: false });

    expect(fake.calls.find((call) => call.table === "follows" && call.operation === "delete")).toBeTruthy();
    const notice = fake.calls.find((call) => call.table === "activity_notifications")!;
    expect(notice.operation).toBe("delete");
    expect(filterValue(notice, "eq", "kind")).toBe("follow");
  });

  it("not myself, not someone blocked, not nobody", async () => {
    useDatabase();
    expect((await follow(ME, { following: true })).status).toBe(400);
    expect((await follow(BLOCKED, { following: true })).status).toBe(404);
    expect((await follow("not-a-uuid", { following: true })).status).toBe(404);
    expect((await follow(DARA, { following: "yes" })).status).toBe(400);

    useDatabase({ missing: true });
    expect((await follow(DARA, { following: true })).status).toBe(404);
  });

  it("needs a signed-in user", async () => {
    mockRequireUser.mockResolvedValue(null);
    expect((await follow(DARA, { following: true })).status).toBe(401);
  });
});

describe("GET /api/users/[userId]/profile", () => {
  it("shows bio, counts and follow state, by id or @username", async () => {
    useDatabase({ following: [DARA] });

    for (const key of [DARA, "@dara"]) {
      const response = await profile(encodeURIComponent(key));
      expect(response.status).toBe(200);
      expect((await response.json()).data).toMatchObject({
        id: DARA,
        username: "dara",
        bio: "Hi there",
        postCount: 6,
        friendCount: 4,
        followerCount: 10,
        followingCount: 3,
        isFollowing: true,
        followsMe: true,
        isMe: false,
      });
    }
  });

  it("a stranger's post count is public posts only", async () => {
    const fake = useDatabase();
    await profile(DARA);

    const count = fake.calls.find((call) => call.table === "posts")!;
    expect(filterValue(count, "eq", "visibility")).toBe("public");
  });

  it("blocked or missing people look missing", async () => {
    useDatabase();
    expect((await profile(BLOCKED)).status).toBe(404);

    useDatabase({ missing: true });
    expect((await profile(DARA)).status).toBe(404);
  });
});

describe("/api/activity", () => {
  const row = (id: string, extra: object) => ({
    id,
    actor_id: DARA,
    post_id: null,
    comment_id: null,
    reaction: null,
    created_at: "2026-12-20T10:00:00Z",
    read_at: null,
    ...extra,
  });

  it("lists my notifications with thumbnails and previews", async () => {
    useDatabase({
      activity: [
        row("a1", { kind: "post_comment", post_id: POST_ID, comment_id: COMMENT_ID }),
        row("a2", { kind: "post_reaction", post_id: POST_ID, reaction: "😂", read_at: "2026-12-20T11:00:00Z" }),
        row("a3", { kind: "follow" }),
        row("a4", { kind: "follow", actor_id: BLOCKED }),
      ],
    });

    const body = await (await GET_ACTIVITY()).json();

    expect(body.data.unreadCount).toBe(2);
    expect(body.data.items).toHaveLength(3);
    expect(body.data.items[0]).toMatchObject({
      id: "a1",
      kind: "post_comment",
      actor: { id: DARA, displayName: "Dara" },
      postId: POST_ID,
      thumbnailUrl: "https://storage.test/read/a/p.jpg",
      preview: "So pretty!",
      read: false,
    });
    expect(body.data.items[1]).toMatchObject({ reaction: "😂", preview: "Angkor at dawn", read: true });
    expect(body.data.items[2]).toMatchObject({ kind: "follow", postId: null, thumbnailUrl: null });
  });

  it("marks everything read", async () => {
    const fake = useDatabase();
    expect((await READ_ACTIVITY()).status).toBe(200);

    const update = fake.calls.find((call) => call.table === "activity_notifications")!;
    expect(update.operation).toBe("update");
    expect(filterValue(update, "eq", "user_id")).toBe(ME);
    expect(filterValue(update, "is", "read_at")).toBeNull();
  });

  it("needs a signed-in user", async () => {
    mockRequireUser.mockResolvedValue(null);
    expect((await GET_ACTIVITY()).status).toBe(401);
    expect((await READ_ACTIVITY()).status).toBe(401);
  });
});
