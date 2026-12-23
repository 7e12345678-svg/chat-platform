// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.hoisted(() => vi.fn());
const membership = vi.hoisted(() => vi.fn());
const sign = vi.hoisted(() => vi.fn());
const bucket = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser }));
vi.mock("@/lib/rate-limit", () => ({ rateLimitResponse: () => null }));
vi.mock("@/lib/chat/membership", async (original) => ({
  ...(await original<typeof import("@/lib/chat/membership")>()),
  checkConversationMembership: membership,
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => ({ storage: { from: bucket } }),
}));

import { POST } from "./route";

const MB = 1024 * 1024;
const ask = (body: unknown) =>
  POST(new Request("https://chat.test/api", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ conversationId: "c1" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ id: "me" });
  membership.mockResolvedValue({ ok: true, role: "member" });
  bucket.mockReturnValue({ createSignedUploadUrl: sign });
  sign.mockImplementation(async (path: string) => ({ data: { path, signedUrl: `https://db.test/${path}` }, error: null }));
});

describe("POST /api/conversations/[conversationId]/uploads", () => {
  it("gives a link for a 10 MB document, in my own folder of this chat", async () => {
    const response = await ask({ name: "របាយការណ៍ 1.pdf", type: "application/pdf", size: 10 * MB });
    const { data } = await response.json();

    expect(response.status).toBe(200);
    expect(bucket).toHaveBeenCalledWith("message-files");
    expect(data.path).toMatch(/^me\/c1\/[0-9a-f-]{36}-[a-zA-Z0-9._-]+\.pdf$/);
    expect(data.signedUrl).toBe(`https://db.test/${data.path}`);
  });

  it("puts photos with the photos, and names a GIF .gif", async () => {
    const { data } = await (await ask({ name: "pasted image", type: "image/gif", size: 5 * MB })).json();

    expect(bucket).toHaveBeenCalledWith("message-images");
    expect(data.path).toMatch(/-pasted_image\.gif$/);
  });

  it("never leaves my folder, whatever the file is called", async () => {
    const { data } = await (await ask({ name: "../../other/x.pdf", type: "application/pdf", size: 1 })).json();

    expect(data.path.split("/")).toHaveLength(3);
    expect(data.path.startsWith("me/c1/")).toBe(true);
    expect(data.path).not.toContain("..");
  });

  it.each([
    ["a file over 10 MB", { name: "a.pdf", type: "application/pdf", size: 10 * MB + 1 }],
    ["a photo over 5 MB", { name: "a.png", type: "image/png", size: 5 * MB + 1 }],
    ["an empty file", { name: "a.pdf", type: "application/pdf", size: 0 }],
    ["a web page", { name: "a.html", type: "text/html", size: 10 }],
    ["no name", { type: "application/pdf", size: 10 }],
    ["nothing", null],
  ])("refuses %s", async (_what, body) => {
    expect((await ask(body)).status).toBe(400);
    expect(sign).not.toHaveBeenCalled();
  });

  it("is only for members who are signed in", async () => {
    const file = { name: "a.pdf", type: "application/pdf", size: 10 };

    membership.mockResolvedValue({ ok: false, status: 403, message: "You are not a member of this conversation" });
    expect((await ask(file)).status).toBe(403);

    requireUser.mockResolvedValue(null);
    expect((await ask(file)).status).toBe(401);
    expect(sign).not.toHaveBeenCalled();
  });

  it("says so when storage gives no link", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    sign.mockResolvedValue({ data: null, error: new Error("down") });

    expect((await ask({ name: "a.pdf", type: "application/pdf", size: 10 })).status).toBe(500);
  });
});
