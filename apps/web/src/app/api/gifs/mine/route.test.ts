// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { GET, POST } from "./route";

const tenorFetch = vi.fn();

const ME = "11111111-1111-4111-8111-111111111111";
const GIF_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GIF_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MESSAGE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const GIF_BYTES = new TextEncoder().encode("GIF89a-test-bytes");

interface State {
  /** Files in my GIF folder. */
  files?: string[];
  member?: boolean;
  message?: { conversation_id: string; image_url: string | null; gif_url?: string | null; deleted_at: string | null } | null;
}

const storage = {
  list: vi.fn(),
  upload: vi.fn(async (path: string) => ({ data: { path }, error: null })),
  copy: vi.fn(async (_from: string, to: string) => ({ data: { path: to }, error: null })),
  createSignedUrls: vi.fn(async (paths: string[]) => ({
    data: paths.map((path) => ({ path, signedUrl: `https://signed.test/${path}` })),
    error: null,
  })),
};

function useDatabase(state: State = {}) {
  storage.list.mockImplementation(async () => ({
    data: (state.files ?? []).map((name) => ({ name })),
    error: null,
  }));

  const fake = createFakeSupabase((query: FakeQuery): FakeResult => {
    if (query.table === "messages") {
      return {
        data:
          state.message === undefined
            ? { id: MESSAGE, conversation_id: "chat-1", image_url: `someone/chat-1/x-gif.gif`, deleted_at: null }
            : state.message && { id: MESSAGE, ...state.message },
        error: null,
      };
    }

    if (query.table === "conversation_members") {
      return { data: state.member === false ? null : { conversation_id: "chat-1", role: "member" }, error: null };
    }

    return { data: null, error: null };
  });

  mockAdminClient.mockReturnValue({ ...fake.client, storage: { from: () => storage } });
  return fake;
}

const upload = (file: File) => {
  const form = new FormData();
  form.append("file", file);
  return new Request("http://localhost/api/gifs/mine", { method: "POST", body: form });
};

const saveFrom = (messageId: unknown) =>
  new Request("http://localhost/api/gifs/mine", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messageId }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
  tenorFetch.mockResolvedValue(new Response(GIF_BYTES, { status: 200, headers: { "Content-Type": "image/gif" } }));
  vi.stubGlobal("fetch", tenorFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/gifs/mine", () => {
  it("needs a signed-in user", async () => {
    mockRequireUser.mockResolvedValue(null);
    useDatabase();

    expect((await GET()).status).toBe(401);
  });

  it("lists my GIFs newest first with URLs", async () => {
    useDatabase({ files: [`${GIF_B}.gif`, `${GIF_A}.gif`, ".emptyFolderPlaceholder"] });

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(storage.list).toHaveBeenCalledWith(`${ME}/gifs`, expect.objectContaining({ sortBy: { column: "created_at", order: "desc" } }));
    expect(body.data.gifs).toEqual([
      { id: GIF_B, url: `https://signed.test/${ME}/gifs/${GIF_B}.gif` },
      { id: GIF_A, url: `https://signed.test/${ME}/gifs/${GIF_A}.gif` },
    ]);
  });
});

describe("POST /api/gifs/mine (a GIF I made)", () => {
  it("keeps a GIF in my folder", async () => {
    useDatabase();

    const response = await POST(upload(new File([GIF_BYTES], "made.gif", { type: "image/gif" })));
    const body = await response.json();

    expect(response.status).toBe(201);
    const [path, , options] = storage.upload.mock.calls[0] as unknown as [string, unknown, { contentType: string }];
    expect(path).toMatch(new RegExp(`^${ME}/gifs/[0-9a-f-]{36}\\.gif$`));
    expect(options.contentType).toBe("image/gif");
    expect(body.data.gif.url).toBe(`https://signed.test/${path}`);
  });

  it("refuses a file that is not really a GIF", async () => {
    useDatabase();

    const response = await POST(upload(new File(["<html>"], "fake.gif", { type: "image/gif" })));

    expect(response.status).toBe(400);
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it("refuses other image types and big files", async () => {
    useDatabase();

    expect((await POST(upload(new File([GIF_BYTES], "a.png", { type: "image/png" })))).status).toBe(400);

    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(GIF_BYTES);
    expect((await POST(upload(new File([big], "big.gif", { type: "image/gif" })))).status).toBe(400);
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it("stops when the collection is full", async () => {
    useDatabase({
      files: Array.from({ length: 60 }, (_, index) => `${GIF_A.slice(0, -2)}${String(index).padStart(2, "0")}.gif`),
    });

    const response = await POST(upload(new File([GIF_BYTES], "made.gif", { type: "image/gif" })));
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.message).toMatch(/60/);
    expect(storage.upload).not.toHaveBeenCalled();
  });
});

describe("POST /api/gifs/mine (save a GIF from a message)", () => {
  it("copies the GIF into my folder", async () => {
    useDatabase();

    const response = await POST(saveFrom(MESSAGE));

    expect(response.status).toBe(201);
    expect(storage.copy).toHaveBeenCalledWith("someone/chat-1/x-gif.gif", expect.stringMatching(new RegExp(`^${ME}/gifs/[0-9a-f-]{36}\\.gif$`)));
  });

  it("refuses a message from a chat I'm not in", async () => {
    useDatabase({ member: false });

    expect((await POST(saveFrom(MESSAGE))).status).toBe(403);
    expect(storage.copy).not.toHaveBeenCalled();
  });

  it("refuses a message without a GIF, a deleted one and a bad id", async () => {
    useDatabase({ message: { conversation_id: "chat-1", image_url: "someone/chat-1/photo.jpg", deleted_at: null } });
    expect((await POST(saveFrom(MESSAGE))).status).toBe(400);

    useDatabase({ message: { conversation_id: "chat-1", image_url: "a/b/c.gif", deleted_at: "2026-12-22T00:00:00Z" } });
    expect((await POST(saveFrom(MESSAGE))).status).toBe(404);

    useDatabase({ message: null });
    expect((await POST(saveFrom(MESSAGE))).status).toBe(404);

    useDatabase();
    expect((await POST(saveFrom("../etc"))).status).toBe(400);
    expect(storage.copy).not.toHaveBeenCalled();
  });

  it("keeps a Tenor GIF someone sent", async () => {
    const tenor = "https://media.tenor.com/abc/cat.gif";
    useDatabase({ message: { conversation_id: "chat-1", image_url: null, gif_url: tenor, deleted_at: null } });

    const response = await POST(saveFrom(MESSAGE));

    expect(response.status).toBe(201);
    expect(tenorFetch).toHaveBeenCalledWith(tenor, expect.objectContaining({ redirect: "error" }));
    const [path, bytes, options] = storage.upload.mock.calls[0] as unknown as [string, Uint8Array, { contentType: string }];
    expect(path).toMatch(new RegExp(`^${ME}/gifs/[0-9a-f-]{36}\\.gif$`));
    expect(Array.from(bytes)).toEqual(Array.from(GIF_BYTES));
    expect(options.contentType).toBe("image/gif");
    expect(storage.copy).not.toHaveBeenCalled();
  });

  it("refuses a Tenor answer that is not a GIF or too big, and links off Tenor", async () => {
    const tenor = "https://media.tenor.com/abc/cat.gif";

    useDatabase({ message: { conversation_id: "chat-1", image_url: null, gif_url: tenor, deleted_at: null } });
    tenorFetch.mockResolvedValueOnce(new Response("<html>", { status: 200, headers: { "Content-Type": "text/html" } }));
    expect((await POST(saveFrom(MESSAGE))).status).toBe(502);

    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(GIF_BYTES);
    tenorFetch.mockResolvedValueOnce(new Response(big, { status: 200, headers: { "Content-Type": "image/gif" } }));
    expect((await POST(saveFrom(MESSAGE))).status).toBe(502);

    tenorFetch.mockRejectedValueOnce(new TypeError("redirect"));
    expect((await POST(saveFrom(MESSAGE))).status).toBe(502);

    useDatabase({ message: { conversation_id: "chat-1", image_url: null, gif_url: "https://evil.test/x.gif", deleted_at: null } });
    expect((await POST(saveFrom(MESSAGE))).status).toBe(400);
    expect(tenorFetch).toHaveBeenCalledTimes(3);
    expect(storage.upload).not.toHaveBeenCalled();
  });
});
