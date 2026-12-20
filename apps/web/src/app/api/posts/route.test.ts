// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, filterValue, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { DELETE as DELETE_COMMENT } from "./[postId]/comments/[commentId]/route";
import { GET as GET_COMMENTS, POST as COMMENT } from "./[postId]/comments/route";
import { POST as LIKE } from "./[postId]/like/route";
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
}

const profileRow = (id: string) => ({ id, username: `u${id[0]}`, display_name: `User ${id[0]}`, avatar_url: null });

let removed: string[][];
let fileBytes: Record<string, number[] | null>;

function useDatabase({ post = null, comment = null, friends = [FRIEND], blocked = [] }: Setup = {}) {
  const postRow = post
    ? {
        id: POST_ID,
        user_id: FRIEND,
        caption: "hello",
        media: [],
        visibility: "friends",
        like_count: 0,
        comment_count: 0,
        created_at: "2026-12-20T10:00:00Z",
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
      case "profiles":
        return { data: [ME, FRIEND, STRANGER].map(profileRow), error: null };
      case "posts":
        if (query.operation === "insert") {
          return { data: { ...(query.payload as object), id: POST_ID, like_count: 0, comment_count: 0, created_at: "2026-12-20T11:00:00Z", edited_at: null }, error: null };
        }
        if (query.operation === "update") return { data: { ...postRow, ...(query.payload as object) }, error: null };
        if (query.operation === "delete") return { data: null, error: null };
        if (query.columns === "like_count") return { data: { like_count: 7 }, error: null };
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

  it("home feed: me and my friends, newest first", async () => {
    const fake = useDatabase({ post: {} });
    const response = await GET(new Request("http://localhost/api/posts"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.posts[0]).toMatchObject({ id: POST_ID, caption: "hello", isMine: false, likedByMe: false });
    expect(body.data.nextCursor).toBeNull();

    const query = fake.calls.find((call) => call.table === "posts")!;
    expect(filterValue(query, "in", "user_id")).toEqual([ME, FRIEND]);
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
  it("likes a post I can see and returns the count", async () => {
    const fake = useDatabase({ post: {} });
    const response = await LIKE(json({ liked: true }), params);

    expect(await response.json()).toEqual({ success: true, data: { liked: true, likeCount: 7 } });
    expect(fake.calls.find((call) => call.table === "post_likes")?.payload).toEqual({ post_id: POST_ID, user_id: ME });
  });

  it("can't like a friends-only post of a stranger", async () => {
    useDatabase({ post: { user_id: STRANGER } });
    expect((await LIKE(json({ liked: true }), params)).status).toBe(404);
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
