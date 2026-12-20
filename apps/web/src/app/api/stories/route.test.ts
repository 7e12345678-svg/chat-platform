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

const ME = "11111111-1111-4111-8111-111111111111";
const FRIEND = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const STORY = "44444444-4444-4444-8444-444444444444";

const uploads: string[] = [];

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
        remove: async () => ({ error: null }),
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
  mockRequireUser.mockResolvedValue({ id: ME });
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
