// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { GET, PUT } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const CHAT = "chat-1";

interface State {
  member?: boolean;
  /** Current theme row. */
  theme?: { theme: string | null; theme_accent: string | null; theme_background_path: string | null };
  /** The theme columns don't exist yet. */
  missingColumns?: boolean;
}

const storage = {
  upload: vi.fn(async () => ({ data: { path: "x" }, error: null })),
  remove: vi.fn(async () => ({ data: [], error: null })),
  createSignedUrls: vi.fn(async (paths: string[]) => ({
    data: paths.map((path) => ({ path, signedUrl: `https://signed.test/${path}` })),
    error: null,
  })),
};

function useDatabase(state: State = {}) {
  const fake = createFakeSupabase((query: FakeQuery): FakeResult => {
    if (query.table === "conversation_members") {
      return { data: state.member === false ? null : { conversation_id: CHAT, role: "member" }, error: null };
    }

    if (query.table === "conversations") {
      if (state.missingColumns) {
        return { data: null, error: { code: "42703", message: "column conversations.theme does not exist" } };
      }

      if (query.operation === "update") {
        return { data: { id: CHAT }, error: null };
      }

      return {
        data: { id: CHAT, ...(state.theme ?? { theme: null, theme_accent: null, theme_background_path: null }) },
        error: null,
      };
    }

    if (query.table === "messages" && query.operation === "insert") {
      return {
        data: {
          id: "m1",
          conversation_id: CHAT,
          sender_id: ME,
          content: (query.payload as { content: string }).content,
          image_url: null,
          status: "read",
          created_at: "2026-12-22T10:00:00.000Z",
          call_info: (query.payload as { call_info: unknown }).call_info,
        },
        error: null,
      };
    }

    return { data: null, error: null };
  });

  mockAdminClient.mockReturnValue({ ...fake.client, storage: { from: () => storage } });
  return fake;
}

const context = { params: Promise.resolve({ conversationId: CHAT }) };

const putJson = (body: unknown) =>
  PUT(
    new Request(`http://localhost/api/conversations/${CHAT}/theme`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    context,
  );

const putPhoto = (file: File, accent = "pink") => {
  const form = new FormData();
  form.set("file", file);
  form.set("accent", accent);

  return PUT(new Request(`http://localhost/api/conversations/${CHAT}/theme`, { method: "PUT", body: form }), context);
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("PUT /api/conversations/[id]/theme", () => {
  it("needs a signed-in member", async () => {
    mockRequireUser.mockResolvedValue(null);
    useDatabase();
    expect((await putJson({ theme: "ocean" })).status).toBe(401);

    mockRequireUser.mockResolvedValue({ id: ME });
    useDatabase({ member: false });
    expect((await putJson({ theme: "ocean" })).status).toBe(403);
  });

  it("refuses an unknown theme", async () => {
    useDatabase();
    expect((await putJson({ theme: "lava" })).status).toBe(400);
  });

  it("saves a ready-made theme and announces it quietly", async () => {
    const fake = useDatabase();

    const response = await putJson({ theme: "ocean" });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.theme).toEqual({ id: "ocean", accent: null, backgroundUrl: null });

    const update = fake.calls.find((call) => call.table === "conversations" && call.operation === "update");
    expect(update?.payload).toEqual({ theme: "ocean", theme_accent: null, theme_background_path: null });

    const insert = fake.calls.find((call) => call.table === "messages" && call.operation === "insert");
    expect(insert?.payload).toMatchObject({
      conversation_id: CHAT,
      sender_id: ME,
      content: "changed the theme",
      call_info: { event: "theme", theme: "ocean" },
      // Never unread, never a notification.
      status: "read",
    });
    expect(body.data.message.event).toEqual({ type: "theme", theme: "ocean" });
  });

  it("resets for everyone and deletes the old photo", async () => {
    const fake = useDatabase({
      theme: { theme: "photo", theme_accent: "pink", theme_background_path: `${CHAT}/theme/old.jpg` },
    });

    const response = await putJson({ theme: null });

    expect(response.status).toBe(200);
    expect((await response.json()).data.theme).toBeNull();
    expect(storage.remove).toHaveBeenCalledWith([`${CHAT}/theme/old.jpg`]);

    const insert = fake.calls.find((call) => call.table === "messages" && call.operation === "insert");
    expect(insert?.payload).toMatchObject({ content: "reset the theme", call_info: { event: "theme", theme: null } });
  });

  it("saves a photo theme in the chat's private folder", async () => {
    const fake = useDatabase();
    const photo = new File([new Uint8Array([1, 2, 3])], "beach.jpg", { type: "image/jpeg" });

    const response = await putPhoto(photo);
    const body = await response.json();

    expect(response.status).toBe(200);
    const [path] = storage.upload.mock.calls[0] as unknown as [string];
    expect(path).toMatch(new RegExp(`^${CHAT}/theme/[0-9a-f-]+\\.jpg$`));

    const update = fake.calls.find((call) => call.table === "conversations" && call.operation === "update");
    expect(update?.payload).toEqual({ theme: "photo", theme_accent: "pink", theme_background_path: path });
    expect(body.data.theme).toEqual({ id: "photo", accent: "pink", backgroundUrl: `https://signed.test/${path}` });
  });

  it("refuses files that aren't photos, and unknown accents", async () => {
    useDatabase();
    expect((await putPhoto(new File(["<svg/>"], "x.svg", { type: "image/svg+xml" }))).status).toBe(400);
    expect((await putPhoto(new File([new Uint8Array([1])], "x.jpg", { type: "image/jpeg" }), "#fff")).status).toBe(400);
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it("explains when the database isn't updated yet", async () => {
    useDatabase({ missingColumns: true });

    const response = await putJson({ theme: "ocean" });

    expect(response.status).toBe(503);
    expect((await response.json()).message).toBe("Themes need a database update. Please try again later.");
  });
});

describe("GET /api/conversations/[id]/theme", () => {
  const get = () => GET(new Request(`http://localhost/api/conversations/${CHAT}/theme`), context);

  it("gives members the theme with a fresh photo URL", async () => {
    useDatabase({ theme: { theme: "photo", theme_accent: null, theme_background_path: `${CHAT}/theme/a.jpg` } });

    const body = await (await get()).json();

    expect(body.data.theme).toEqual({ id: "photo", accent: null, backgroundUrl: `https://signed.test/${CHAT}/theme/a.jpg` });
  });

  it("never hands the photo to someone outside the chat", async () => {
    useDatabase({ member: false, theme: { theme: "photo", theme_accent: null, theme_background_path: "p.jpg" } });

    expect((await get()).status).toBe(403);
    expect(storage.createSignedUrls).not.toHaveBeenCalled();
  });

  it("answers 'normal look' before the migration", async () => {
    useDatabase({ missingColumns: true });

    const body = await (await get()).json();

    expect(body.data.theme).toBeNull();
  });
});