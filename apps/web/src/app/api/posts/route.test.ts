// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetDuePostsTimer } from "@/lib/post-publishing";
import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, filterValue, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { DELETE as DELETE_COMMENT } from "./[postId]/comments/[commentId]/route";
import { GET as GET_COMMENTS, POST as COMMENT } from "./[postId]/comments/route";
import { POST as LIKE } from "./[postId]/like/route";
import { POST as SAVE } from "./[postId]/save/route";
import { POST as VIEW } from "./[postId]/view/route";
import { DELETE, PATCH } from "./[postId]/route";
import { GET, POST } from "./route";
import { POST as UPLOADS } from "./uploads/route";

const ME = "11111111-1111-4111-8111-111111111111";
const FRIEND = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const POST_ID = "44444444-4444-4444-8444-444444444444";
const COMMENT_ID = "55555555-5555-4555-8555-555555555555";
const FILE = "66666666-6666-4666-8666-666666666666";

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const MP4 = [0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70];

interface Setup {
  post?: Record<string, unknown> | null;
  comment?: Record<string, unknown> | null;
  friends?: string[];
  blocked?: string[];
  following?: string[];
  saved?: string[];
  viewError?: { message: string; code?: string } | null;
  /** Scheduled posts whose time has come (notify_pending). */
  due?: Record<string, unknown>[];
}

const profileRow = (id: string) => ({ id, username: `user${id[0]}`, display_name: `User ${id[0]}`, avatar_url: null });

let removed: string[][];
let fileBytes: Record<string, number[] | null>;

function useDatabase({
  post = null,
  comment = null,
  friends = [FRIEND],
  blocked = [],
  following = [],
  saved = [],
  viewError = null,
  due = [],
}: Setup = {}) {
  const postRow = post
    ? {
        id: POST_ID,
        user_id: FRIEND,
        caption: "hello",
        media: [],
        visibility: "friends",
        like_count: 0,
        comment_count: 0,
        created_at: "2026-12-19T10:00:00Z",
        edited_at: null,
        ...post,
      }
    : null;

  const fake = createFakeSupabase((query: FakeQuery) => {
    switch (query.table) {
      case "friend_requests":
        return { data: friends.map((id) => ({ requester_id: ME, addressee_id: id })), error: null };
      case "blocks":
        return {
          data: query.columns === "blocked_id" ? blocked.map((id) => ({ blocked_id: id })) : [],
          error: null,
        };
      case "profiles": {
        const rows = [ME, FRIEND, STRANGER].map(profileRow);
        const usernames = filterValue(query, "in", "username") as string[] | undefined;
        return { data: usernames ? rows.filter((row) => usernames.includes(row.username)) : rows, error: null };
      }
      case "follows":
        return { data: following.map((id) => ({ followee_id: id })), error: null };
      case "saved_posts":
        if (query.operation !== "select") return { data: null, error: null };
        return {
          data: query.columns === "post_id" ? saved.map((id) => ({ post_id: id })) : saved.map((id) => ({ post_id: id, created_at: "2026-12-20T13:00:00Z" })),
          error: null,
        };
      case "post_views":
        return { data: null, error: viewError };
      case "posts":
        if (query.operation === "insert") {
          return {
            data: {
              created_at: "2026-12-19T11:00:00Z",
              ...(query.payload as object),
              id: POST_ID,
              like_count: 0,
              comment_count: 0,
              edited_at: null,
            },
            error: null,
          };
        }
        if (filterValue(query, "eq", "notify_pending") === true) {
          // notifyDuePosts: the due list, then the claimed rows.
          return { data: query.operation === "update" ? due : due.map((row) => ({ id: row.id })), error: null };
        }
        if (query.operation === "update") return { data: { ...postRow, ...(query.payload as object) }, error: null };
        if (query.operation === "delete") return { data: null, error: null };
        if (query.columns?.startsWith("like_count")) {
          return { data: { like_count: 7, reaction_counts: { "❤️": 5, "😂": 2, "😮": 0 } }, error: null };
        }
        if (query.single === "maybeSingle") return { data: postRow, error: null };
        return { data: postRow ? [postRow] : [], error: null };
      case "post_likes":
        return { data: [], error: null };
      case "post_comments":
        if (query.operation === "insert") {
          return { data: { id: COMMENT_ID, post_id: POST_ID, user_id: ME, content: (query.payload as { content: string }).content, created_at: "2026-12-20T12:00:00Z" }, error: null };
        }
        if (query.operation === "delete") return { data: null, error: null };
        if (query.single === "maybeSingle") return { data: comment, error: null };
        return { data: [], error: null };
      default:
        return { data: null, error: null };
    }
  });

  const client = Object.assign(fake.client, {
    storage: {
      from: () => ({
        createSignedUploadUrl: async (path: string) => ({
          data: { path, token: "tok", signedUrl: `https://storage.test/upload/${path}?token=tok` },
          error: null,
        }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://storage.test/read/${path}` }, error: null }),
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map((path) => ({ path, signedUrl: `https://storage.test/read/${path}` })),
          error: null,
        }),
        remove: async (paths: string[]) => {
          removed.push(paths);
          return { error: null };
        },
      }),
    },
  });

  mockAdminClient.mockReturnValue(client);
  return fake;
}

const json = (body: unknown, method = "POST") =>
  new Request("http://localhost/api/posts", { method, body: JSON.stringify(body) });
const params = { params: Promise.resolve({ postId: POST_ID }) };

beforeEach(() => {
  resetRateLimits();
  // Due-post checks are tested on their own below.
  resetDuePostsTimer(Date.now());
  removed = [];
  fileBytes = {};
  mockRequireUser.mockResolvedValue({ id: ME });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = url.replace("https://storage.test/read/", "");
      const bytes = fileBytes[path];
      return bytes ? new Response(new Uint8Array([...bytes, ...new Array(32).fill(0)])) : new Response("missing", { status: 404 });
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("GET /api/posts", () => {
  it("needs a signed-in user", async () => {
    mockRequireUser.mockResolvedValue(null);
    expect((await GET(new Request("http://localhost/api/posts"))).status).toBe(401);
  });

  it("home feed: public posts from anyone, mine and my friends'", async () => {
    const fake = useDatabase({ post: {} });
    const response = await GET(new Request("http://localhost/api/posts"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.posts[0]).toMatchObject({ id: POST_ID, caption: "hello", isMine: false, likedByMe: false });
    expect(body.data.nextCursor).toBeNull();

    const query = fake.calls.find((call) => call.table === "posts")!;
    expect(filterValue(query, "or", "")).toBe(`visibility.eq.public,user_id.in.(${ME},${FRIEND})`);
  });

  it("a stranger's posts: public only", async () => {
    const fake = useDatabase({ friends: [] });
    await GET(new Request(`http://localhost/api/posts?userId=${STRANGER}`));

    const query = fake.calls.find((call) => call.table === "posts")!;
    expect(filterValue(query, "eq", "user_id")).toBe(STRANGER);
    expect(filterValue(query, "eq", "visibility")).toBe("public");
  });

  it("nothing from someone blocked", async () => {
    const fake = useDatabase({ blocked: [STRANGER] });
    const body = await (await GET(new Request(`http://localhost/api/posts?userId=${STRANGER}`))).json();

    expect(body.data.posts).toEqual([]);
    expect(fake.calls.some((call) => call.table === "posts")).toBe(false);
  });

  it("home feed: without friends too, but nobody blocked", async () => {
    const fake = useDatabase({ friends: [], blocked: [STRANGER] });
    await GET(new Request("http://localhost/api/posts"));

    const query = fake.calls.find((call) => call.table === "posts")!;
    expect(filterValue(query, "or", "")).toBe(`visibility.eq.public,user_id.in.(${ME})`);
    expect(filterValue(query, "not:in", "user_id")).toBe(`(${STRANGER})`);
  });

  it("reels: public or friends' reels, nobody blocked", async () => {
    const fake = useDatabase({ blocked: [STRANGER] });
    const response = await GET(new Request("http://localhost/api/posts?feed=reels"));

    expect(response.status).toBe(200);
    const query = fake.calls.find((call) => call.table === "posts")!;
    expect(filterValue(query, "eq", "is_reel")).toBe(true);
    expect(filterValue(query, "or", "")).toBe(`visibility.eq.public,user_id.in.(${ME},${FRIEND})`);
    expect(filterValue(query, "not:in", "user_id")).toBe(`(${STRANGER})`);
  });

  it("explore by hashtag", async () => {
    const fake = useDatabase();
    await GET(new Request("http://localhost/api/posts?feed=explore&tag=%23Angkor"));

    const query = fake.calls.find((call) => call.table === "posts")!;
    expect(filterValue(query, "contains", "hashtags")).toEqual(["angkor"]);
    expect((await GET(new Request("http://localhost/api/posts?feed=explore&tag=a,b"))).status).toBe(400);
    expect((await GET(new Request("http://localhost/api/posts?feed=nope"))).status).toBe(400);
  });

  it("searches captions, wildcards matched literally", async () => {
    const fake = useDatabase();
    await GET(new Request(`http://localhost/api/posts?feed=explore&q=${encodeURIComponent(" 50%_off ")}`));

    const query = fake.calls.find((call) => call.table === "posts")!;
    expect(filterValue(query, "ilike", "caption")).toBe("%50\\%\\_off%");
  });

  it("saved posts: only ones I can still see", async () => {
    useDatabase({ post: { user_id: STRANGER }, saved: [POST_ID] });
    const hidden = await (await GET(new Request("http://localhost/api/posts?feed=saved"))).json();
    expect(hidden.data.posts).toEqual([]);

    useDatabase({ post: {}, saved: [POST_ID] });
    const visible = await (await GET(new Request("http://localhost/api/posts?feed=saved"))).json();
    expect(visible.data.posts[0]).toMatchObject({ id: POST_ID, saved: true });
  });

  it("pages with a cursor", async () => {
    const fake = useDatabase();
    await GET(new Request("http://localhost/api/posts?before=2026-12-19T00:00:00.000Z"));

    const query = fake.calls.find((call) => call.table === "posts")!;
    expect(filterValue(query, "lt", "created_at")).toBe("2026-12-19T00:00:00.000Z");
  });
});

describe("POST /api/posts/uploads", () => {
  it("gives a signed URL per file in my folder", async () => {
    useDatabase();
    const response = await UPLOADS(
      json({ files: [{ type: "image/png", size: 1000 }, { type: "video/mp4", size: 2000 }] }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.uploads).toHaveLength(2);
    expect(body.data.uploads[0].path).toMatch(new RegExp(`^${ME}/[0-9a-f-]{36}\\.png$`));
    expect(body.data.uploads[1]).toMatchObject({ kind: "video" });
    expect(body.data.uploads[1].path).toMatch(/\.mp4$/);
  });

  it("refuses unsupported or oversized files", async () => {
    useDatabase();
    expect((await UPLOADS(json({ files: [{ type: "text/html", size: 10 }] }))).status).toBe(400);
    expect((await UPLOADS(json({ files: [{ type: "video/mp4", size: 60 * 1024 * 1024 }] }))).status).toBe(400);
    expect((await UPLOADS(json({ files: [] }))).status).toBe(400);
  });
});

describe("POST /api/posts", () => {
  const photo = `${ME}/${FILE}.jpg`;

  it("shares a text post", async () => {
    const fake = useDatabase();
    const response = await POST(json({ caption: "  first post  ", visibility: "public" }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data).toMatchObject({ caption: "first post", visibility: "public", isMine: true });
    expect(fake.calls.find((call) => call.operation === "insert")?.payload).toMatchObject({
      user_id: ME,
      caption: "first post",
      visibility: "public",
      media: [],
    });
  });

  it("saves hashtags and tells people mentioned", async () => {
    const fake = useDatabase();
    await POST(json({ caption: "Sunset #Angkor #angkor #trip with @user2", visibility: "public" }));

    expect(fake.calls.find((call) => call.table === "posts" && call.operation === "insert")?.payload).toMatchObject({
      hashtags: ["angkor", "trip"],
      is_reel: false,
    });
    expect(fake.calls.find((call) => call.table === "activity_notifications" && call.operation === "insert")?.payload).toEqual([
      expect.objectContaining({ user_id: FRIEND, actor_id: ME, kind: "mention", post_id: POST_ID }),
    ]);
  });

  it("a reel is one short video", async () => {
    const video = `${ME}/${FILE}.mp4`;
    fileBytes[video] = MP4;
    useDatabase();

    expect((await POST(json({ isReel: true, media: [{ path: video, duration: 120 }] }))).status).toBe(400);

    fileBytes[photo] = JPEG;
    expect((await POST(json({ isReel: true, media: [{ path: photo }] }))).status).toBe(400);

    const fake = useDatabase();
    const response = await POST(json({ isReel: true, media: [{ path: video, duration: 30 }] }));

    expect(response.status).toBe(201);
    expect(fake.calls.find((call) => call.table === "posts" && call.operation === "insert")?.payload).toMatchObject({
      is_reel: true,
    });
  });

  it("checks every uploaded file before saving", async () => {
    fileBytes[photo] = JPEG;
    fileBytes[`${ME}/${FILE.replace("6666", "7777")}.mp4`] = MP4;
    const fake = useDatabase();

    const response = await POST(
      json({
        media: [
          { path: photo, width: 1080, height: 1350 },
          { path: `${ME}/${FILE.replace("6666", "7777")}.mp4` },
        ],
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data.media).toEqual([
      { kind: "image", url: `https://storage.test/read/${photo}`, width: 1080, height: 1350 },
      expect.objectContaining({ kind: "video", width: null }),
    ]);
    expect((fake.calls.find((call) => call.operation === "insert")?.payload as { media: unknown[] }).media).toHaveLength(2);
  });

  it("refuses someone else's file, duplicates and missing uploads", async () => {
    useDatabase();
    expect((await POST(json({ media: [{ path: `${FRIEND}/${FILE}.jpg` }] }))).status).toBe(400);
    fileBytes[photo] = JPEG;
    expect((await POST(json({ media: [{ path: photo }, { path: photo }] }))).status).toBe(400);
    delete fileBytes[photo];
    const missing = await POST(json({ media: [{ path: photo }] }));
    expect(missing.status).toBe(400);
    expect((await missing.json()).message).toBe("An upload did not finish. Try again.");
  });

  it("deletes a file whose content doesn't match its type", async () => {
    fileBytes[photo] = [0x3c, 0x68, 0x74, 0x6d, 0x6c]; // "<html"
    const fake = useDatabase();

    const response = await POST(json({ media: [{ path: photo }] }));

    expect(response.status).toBe(400);
    expect(removed).toEqual([[photo]]);
    expect(fake.calls.some((call) => call.operation === "insert")).toBe(false);
  });
});

describe("PATCH / DELETE /api/posts/[postId]", () => {
  it("only the author can edit", async () => {
    useDatabase({ post: {} });
    expect((await PATCH(json({ caption: "x" }, "PATCH"), params)).status).toBe(403);

    const fake = useDatabase({ post: { user_id: ME } });
    const response = await PATCH(json({ caption: "new", visibility: "public" }, "PATCH"), params);

    expect(response.status).toBe(200);
    expect(fake.calls.find((call) => call.operation === "update")?.payload).toMatchObject({
      caption: "new",
      visibility: "public",
    });
  });

  it("deletes my post and its files", async () => {
    const media = [{ path: `${ME}/${FILE}.jpg`, kind: "image" }];
    useDatabase({ post: { user_id: ME, media } });

    expect((await DELETE(new Request("http://localhost"), params)).status).toBe(200);
    expect(removed).toEqual([[`${ME}/${FILE}.jpg`]]);
  });

  it("hidden posts look missing", async () => {
    useDatabase({ post: { user_id: STRANGER } });
    expect((await DELETE(new Request("http://localhost"), params)).status).toBe(404);
  });
});

describe("likes and comments", () => {
  it("reacts to a post I can see and returns the counts", async () => {
    const fake = useDatabase({ post: {} });
    const response = await LIKE(json({ reaction: "😂" }), params);

    expect(await response.json()).toEqual({
      success: true,
      data: {
        reaction: "😂",
        likeCount: 7,
        reactions: [
          { emoji: "❤️", count: 5 },
          { emoji: "😂", count: 2 },
        ],
      },
    });
    expect(fake.calls.find((call) => call.table === "post_likes")?.payload).toEqual({
      post_id: POST_ID,
      user_id: ME,
      reaction: "😂",
    });

    // The author is told; an older notice from me is replaced.
    const notices = fake.calls.filter((call) => call.table === "activity_notifications");
    expect(notices.map((call) => call.operation)).toEqual(["delete", "insert"]);
    expect(notices[1].payload).toEqual([
      expect.objectContaining({ user_id: FRIEND, actor_id: ME, kind: "post_reaction", reaction: "😂" }),
    ]);
  });

  it("takes a reaction back, with its notice", async () => {
    const fake = useDatabase({ post: {} });
    const response = await LIKE(json({ reaction: null }), params);

    expect((await response.json()).data.reaction).toBeNull();
    expect(fake.calls.find((call) => call.table === "post_likes")?.operation).toBe("delete");
    const notice = fake.calls.find((call) => call.table === "activity_notifications")!;
    expect(notice.operation).toBe("delete");
    expect(filterValue(notice, "eq", "user_id")).toBe(FRIEND);
  });

  it("no notice for reacting to my own post; unknown emoji refused", async () => {
    const fake = useDatabase({ post: { user_id: ME } });
    expect((await LIKE(json({ reaction: "❤️" }), params)).status).toBe(200);
    expect(fake.calls.some((call) => call.table === "activity_notifications")).toBe(false);
    expect((await LIKE(json({ reaction: "🍕" }), params)).status).toBe(400);
    expect((await LIKE(json({ liked: true }), params)).status).toBe(400);
  });

  it("can't react to a friends-only post of a stranger", async () => {
    useDatabase({ post: { user_id: STRANGER } });
    expect((await LIKE(json({ reaction: "❤️" }), params)).status).toBe(404);
  });

  it("a reply notifies the comment's author and the post's author", async () => {
    const fake = useDatabase({ post: {}, comment: { id: COMMENT_ID, user_id: STRANGER, parent_id: null } });
    const response = await COMMENT(json({ content: "agreed", parentId: COMMENT_ID }), params);

    expect(response.status).toBe(201);
    expect(fake.calls.find((call) => call.table === "post_comments" && call.operation === "insert")?.payload).toMatchObject({
      parent_id: COMMENT_ID,
    });
    const inserts = fake.calls.filter((call) => call.table === "activity_notifications" && call.operation === "insert");
    expect(inserts.map((call) => (call.payload as { user_id: string; kind: string }[])[0])).toEqual([
      expect.objectContaining({ user_id: STRANGER, kind: "comment_reply" }),
      expect.objectContaining({ user_id: FRIEND, kind: "post_comment" }),
    ]);
  });

  it("a reply to a reply stays under the first comment", async () => {
    const TOP = "77777777-7777-4777-8777-777777777777";
    const fake = useDatabase({ post: {}, comment: { id: COMMENT_ID, user_id: STRANGER, parent_id: TOP } });
    await COMMENT(json({ content: "me too", parentId: COMMENT_ID }), params);

    expect(fake.calls.find((call) => call.table === "post_comments" && call.operation === "insert")?.payload).toMatchObject({
      parent_id: TOP,
    });

    useDatabase({ post: {}, comment: null });
    expect((await COMMENT(json({ content: "hi", parentId: COMMENT_ID }), params)).status).toBe(404);
  });

  it("comments, and lists comments", async () => {
    useDatabase({ post: {} });
    const response = await COMMENT(json({ content: " nice! " }), params);

    expect(response.status).toBe(201);
    expect((await response.json()).data).toMatchObject({ content: "nice!", canDelete: true });
    expect((await COMMENT(json({ content: "   " }), params)).status).toBe(400);
    expect((await GET_COMMENTS(new Request("http://localhost"), params)).status).toBe(200);
  });

  it("deletes a comment: its author or the post's author only", async () => {
    const commentParams = { params: Promise.resolve({ postId: POST_ID, commentId: COMMENT_ID }) };

    useDatabase({ post: {}, comment: { id: COMMENT_ID, user_id: STRANGER } });
    expect((await DELETE_COMMENT(new Request("http://localhost"), commentParams)).status).toBe(403);

    useDatabase({ post: { user_id: ME }, comment: { id: COMMENT_ID, user_id: STRANGER } });
    expect((await DELETE_COMMENT(new Request("http://localhost"), commentParams)).status).toBe(200);
  });
});

describe("views and saves", () => {
  it("counts a view once, never my own", async () => {
    let fake = useDatabase({ post: {} });
    expect((await VIEW(new Request("http://localhost", { method: "POST" }), params)).status).toBe(200);
    expect(fake.calls.find((call) => call.table === "post_views")?.payload).toEqual({ post_id: POST_ID, user_id: ME });

    useDatabase({ post: {}, viewError: { message: "duplicate", code: "23505" } });
    expect((await VIEW(new Request("http://localhost", { method: "POST" }), params)).status).toBe(200);

    fake = useDatabase({ post: { user_id: ME } });
    await VIEW(new Request("http://localhost", { method: "POST" }), params);
    expect(fake.calls.some((call) => call.table === "post_views")).toBe(false);

    useDatabase({ post: { user_id: STRANGER } });
    expect((await VIEW(new Request("http://localhost", { method: "POST" }), params)).status).toBe(404);
  });

  it("saves and unsaves a post", async () => {
    let fake = useDatabase({ post: {} });
    const response = await SAVE(json({ saved: true }), params);

    expect(await response.json()).toEqual({ success: true, data: { saved: true } });
    expect(fake.calls.find((call) => call.table === "saved_posts")).toMatchObject({
      operation: "upsert",
      payload: { user_id: ME, post_id: POST_ID },
    });

    fake = useDatabase({ post: {} });
    await SAVE(json({ saved: false }), params);
    expect(fake.calls.find((call) => call.table === "saved_posts")?.operation).toBe("delete");

    useDatabase({ post: { user_id: STRANGER } });
    expect((await SAVE(json({ saved: true }), params)).status).toBe(404);
    expect((await SAVE(json({}), params)).status).toBe(400);
  });
});

describe("drafts and scheduled posts", () => {
  const inAnHour = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const mentionNotices = (fake: ReturnType<typeof useDatabase>) =>
    fake.calls.filter((call) => call.table === "activity_notifications" && call.operation === "insert");

  it("saves a draft: hidden, nobody told yet", async () => {
    const fake = useDatabase();
    const response = await POST(json({ caption: "later @user2", publish: "draft" }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data).toMatchObject({ isDraft: true, scheduledFor: null });
    expect(fake.calls.find((call) => call.table === "posts" && call.operation === "insert")?.payload).toMatchObject({
      is_draft: true,
    });
    expect(mentionNotices(fake)).toEqual([]);
  });

  it("schedules a post for later", async () => {
    const when = inAnHour();
    const fake = useDatabase();
    const body = await (await POST(json({ caption: "soon @user2", publish: "schedule", scheduledAt: when }))).json();

    expect(body.data).toMatchObject({ isDraft: false, scheduledFor: when });
    expect(fake.calls.find((call) => call.table === "posts" && call.operation === "insert")?.payload).toMatchObject({
      is_draft: false,
      created_at: when,
      notify_pending: true,
    });
    expect(mentionNotices(fake)).toEqual([]);

    const tooSoon = await POST(json({ caption: "x", publish: "schedule", scheduledAt: new Date(Date.now() + 60_000).toISOString() }));
    expect(tooSoon.status).toBe(400);
  });

  it("feeds show shared posts only; drafts have their own feed", async () => {
    let fake = useDatabase();
    await GET(new Request("http://localhost/api/posts"));
    let query = fake.calls.find((call) => call.table === "posts" && call.columns?.startsWith("id, user_id"))!;
    expect(filterValue(query, "eq", "is_draft")).toBe(false);
    expect(Date.parse(String(filterValue(query, "lte", "created_at")))).toBeLessThanOrEqual(Date.now());

    fake = useDatabase();
    expect((await GET(new Request("http://localhost/api/posts?feed=drafts"))).status).toBe(200);
    query = fake.calls.find((call) => call.table === "posts" && call.columns?.startsWith("id, user_id"))!;
    expect(filterValue(query, "eq", "user_id")).toBe(ME);
    expect(String(filterValue(query, "or", ""))).toMatch(/^is_draft\.eq\.true,created_at\.gt\./);
  });

  it("other people's drafts and scheduled posts look missing", async () => {
    useDatabase({ post: { is_draft: true } });
    expect((await LIKE(json({ reaction: "❤️" }), params)).status).toBe(404);

    useDatabase({ post: { created_at: inAnHour() } });
    expect((await LIKE(json({ reaction: "❤️" }), params)).status).toBe(404);
  });

  it("shares a draft now and tells the people mentioned", async () => {
    const fake = useDatabase({ post: { user_id: ME, is_draft: true, caption: "hey @user2", visibility: "public" } });
    const response = await PATCH(json({ publish: "now" }, "PATCH"), params);

    expect(response.status).toBe(200);
    const update = fake.calls.find((call) => call.table === "posts" && call.operation === "update")!;
    expect(update.payload).toMatchObject({ is_draft: false, notify_pending: false });
    expect(Date.now() - Date.parse((update.payload as { created_at: string }).created_at)).toBeLessThan(5000);
    expect((mentionNotices(fake)[0].payload as { user_id: string }[])[0]).toMatchObject({ user_id: FRIEND, kind: "mention" });
  });

  it("publishing options are for unpublished posts only", async () => {
    useDatabase({ post: { user_id: ME } });
    expect((await PATCH(json({ publish: "now" }, "PATCH"), params)).status).toBe(400);

    useDatabase({ post: { user_id: ME, is_draft: true } });
    expect((await PATCH(json({ publish: "schedule" }, "PATCH"), params)).status).toBe(400);
  });

  it("when a scheduled post's time comes, its mentions are sent once", async () => {
    const due = [{ ...{ id: POST_ID, user_id: ME, caption: "now live @user2", visibility: "public", media: [] }, is_draft: false, created_at: "2026-12-19T09:00:00Z" }];
    const fake = useDatabase({ due });
    resetDuePostsTimer();

    await GET(new Request("http://localhost/api/posts"));

    const claim = fake.calls.find((call) => call.table === "posts" && call.operation === "update")!;
    expect(claim.payload).toEqual({ notify_pending: false });
    expect(filterValue(claim, "in", "id")).toEqual([POST_ID]);
    expect((mentionNotices(fake)[0].payload as { user_id: string }[])[0]).toMatchObject({ user_id: FRIEND, kind: "mention" });

    // Within 30 s: not checked again.
    const again = useDatabase({ due });
    await GET(new Request("http://localhost/api/posts"));
    expect(again.calls.some((call) => call.operation === "update")).toBe(false);
  });
});
