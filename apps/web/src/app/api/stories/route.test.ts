// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimits } from "@/lib/rate-limit";
import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { DELETE, POST as VIEW } from "./[storyId]/route";
import { POST } from "./route";
import { POST as UPLOAD } from "./upload/route";

const ME = "11111111-1111-4111-8111-111111111111";
const FRIEND = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const STORY = "44444444-4444-4444-8444-444444444444";

const uploads: string[] = [];
const removed: string[] = [];
/** First bytes of the "uploaded" file read back by the API. */
let uploadedBytes = new Uint8Array();

function useDatabase(story: { user_id: string } | null = null, friends: string[] = [FRIEND]) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    switch (query.table) {
      case "stories":
        if (query.operation === "insert") return { data: { id: STORY }, error: null };
        if (query.single === "maybeSingle") {
          return {
            data: story ? { id: STORY, image_path: null, expires_at: "2999-01-01T00:00:00Z", ...story } : null,
            error: null,
          };
        }
        return { data: [], error: null };
      case "friend_requests":
        return { data: friends.map((id) => ({ requester_id: ME, addressee_id: id })), error: null };
      case "blocks":
        return { data: [], error: null };
      default:
        return { data: null, error: null };
    }
  });

  const client = Object.assign(fake.client, {
    storage: {
      from: () => ({
        upload: async (path: string) => {
          uploads.push(path);
          return { data: { path }, error: null };
        },
        remove: async (paths: string[]) => {
          removed.push(...paths);
          return { error: null };
        },
        createSignedUploadUrl: async (path: string) => ({ data: { signedUrl: `https://storage/upload/${path}` }, error: null }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://storage/read/${path}` }, error: null }),
      }),
    },
  });

  mockAdminClient.mockReturnValue(client);
  return fake;
}

const params = { params: Promise.resolve({ storyId: STORY }) };

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  uploads.length = 0;
  removed.length = 0;
  mockRequireUser.mockResolvedValue({ id: ME });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(uploadedBytes, { status: 206 })),
  );
});

const MP4_START = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
const VIDEO_PATH = `${ME}/55555555-5555-4555-8555-555555555555.mp4`;

const postJson = (body: unknown) =>
  POST(
    new Request("http://x/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("video stories", () => {
  it("gives a signed upload URL in my folder, for videos only", async () => {
    useDatabase();
    const upload = (body: unknown) =>
      UPLOAD(new Request("http://x/api/stories/upload", { method: "POST", body: JSON.stringify(body) }));

    const ok = await upload({ type: "video/mp4", size: 5_000_000 });
    expect(ok.status).toBe(200);
    const { data } = await ok.json();
    expect(data.path).toMatch(new RegExp(`^${ME}/[0-9a-f-]{36}\\.mp4$`));
    expect(data.signedUrl).toContain(data.path);

    expect((await upload({ type: "image/png", size: 100 })).status).toBe(400);
    expect((await upload({ type: "video/mp4", size: 60 * 1024 * 1024 })).status).toBe(400);
  });

  it("posts an uploaded video with its length", async () => {
    const fake = useDatabase();
    uploadedBytes = MP4_START;

    const response = await postJson({ kind: "video", path: VIDEO_PATH, durationMs: 12_300, caption: " Fun " });
    expect(response.status).toBe(201);

    const insert = fake.calls.find((call) => call.table === "stories" && call.operation === "insert");
    expect(insert?.payload).toEqual({
      kind: "video",
      image_path: VIDEO_PATH,
      text: "Fun",
      duration_ms: 12_300,
      user_id: ME,
    });
  });

  it("refuses someone else's file, a long video, or a file that isn't a video", async () => {
    useDatabase();
    uploadedBytes = MP4_START;

    const otherPath = `${FRIEND}/55555555-5555-4555-8555-555555555555.mp4`;
    expect((await postJson({ kind: "video", path: otherPath, durationMs: 1000 })).status).toBe(400);
    expect((await postJson({ kind: "video", path: VIDEO_PATH, durationMs: 120_000 })).status).toBe(400);

    uploadedBytes = new TextEncoder().encode("<html>not a video</html>");
    expect((await postJson({ kind: "video", path: VIDEO_PATH, durationMs: 1000 })).status).toBe(400);
    expect(removed).toContain(VIDEO_PATH);
  });
});

describe("POST /api/stories", () => {
  it("returns 401 when not signed in", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await POST(new Request("http://x/api/stories", { method: "POST" }))).status).toBe(401);
  });

  it("posts a text story", async () => {
    const fake = useDatabase();
    const response = await POST(
      new Request("http://x/api/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: " Hello ", background: "ocean" }),
      }),
    );

    expect(response.status).toBe(201);
    const insert = fake.calls.find((call) => call.table === "stories" && call.operation === "insert");
    expect(insert?.payload).toEqual({ kind: "text", text: "Hello", background: "ocean", user_id: ME });
  });

  it("rejects an empty text story", async () => {
    useDatabase();
    const response = await POST(
      new Request("http://x/api/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "  " }),
      }),
    );
    expect(response.status).toBe(400);
  });

  it("rejects an upload that is not really an image", async () => {
    useDatabase();
    const form = new FormData();
    form.append("file", new File(["<html>hi</html>"], "x.png", { type: "image/png" }));

    const response = await POST(new Request("http://x/api/stories", { method: "POST", body: form }));
    expect(response.status).toBe(400);
    expect(uploads).toHaveLength(0);
  });

  it("stores a photo under my folder with its real type", async () => {
    const fake = useDatabase();
    const form = new FormData();
    form.append("file", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2])], "pic.png", { type: "image/png" }));
    form.append("caption", "Beach");

    const response = await POST(new Request("http://x/api/stories", { method: "POST", body: form }));
    expect(response.status).toBe(201);
    expect(uploads[0]).toMatch(new RegExp(`^${ME}/[0-9a-f-]{36}\\.jpg$`));

    const insert = fake.calls.find((call) => call.table === "stories" && call.operation === "insert");
    expect(insert?.payload).toMatchObject({ kind: "image", text: "Beach", image_path: uploads[0] });
  });
});

describe("/api/stories/[storyId]", () => {
  it("records a friend's view", async () => {
    const fake = useDatabase({ user_id: FRIEND });
    expect((await VIEW(new Request("http://x", { method: "POST" }), params)).status).toBe(200);
    expect(fake.calls.some((call) => call.table === "story_views" && call.operation === "upsert")).toBe(true);
  });

  it("hides stories of people who aren't my friends", async () => {
    const fake = useDatabase({ user_id: STRANGER });
    expect((await VIEW(new Request("http://x", { method: "POST" }), params)).status).toBe(404);
    expect(fake.calls.some((call) => call.table === "story_views")).toBe(false);
  });

  it("only lets the owner delete", async () => {
    useDatabase({ user_id: FRIEND });
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), params)).status).toBe(404);

    const fake = useDatabase({ user_id: ME });
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), params)).status).toBe(200);
    expect(fake.calls.some((call) => call.table === "stories" && call.operation === "delete")).toBe(true);
  });
});
