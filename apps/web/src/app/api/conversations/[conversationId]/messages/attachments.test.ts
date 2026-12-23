// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/* Sending what was uploaded. No database: see INTEGRATION_TESTS. */

const checkStoredUpload = vi.hoisted(() => vi.fn());
const insert = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: async () => ({ id: "me" }) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimitResponse: () => null, sharedRateLimitResponse: async () => null }));
vi.mock("@/lib/chat/membership", async (original) => ({
  ...(await original<typeof import("@/lib/chat/membership")>()),
  checkConversationMembership: async () => ({ ok: true, role: "member" }),
}));
vi.mock("@/lib/chat/uploads", () => ({ checkStoredUpload }));
vi.mock("@/lib/push", () => ({ schedulePush: () => undefined, notifyNewMessage: vi.fn(), previewForPush: () => "" }));
vi.mock("@/lib/supabase/server", () => {
  const nothing = { data: null, error: null, count: 0 };
  const query = (answer: unknown): unknown =>
    new Proxy({}, {
      get: (_target, name) =>
        name === "then"
          ? (resolve: (value: unknown) => void) => resolve(answer)
          : (row: Record<string, unknown>) => {
              if (name === "insert") {
                insert(row);
                return query({ data: { ...row, id: "m1", created_at: "2026-12-23T08:00:00.000Z" }, error: null });
              }
              return query(answer);
            },
    });

  return {
    createSupabaseAdminClient: () => ({
      from: (table: string) =>
        query(table === "conversations" ? { data: { id: "c1", kind: "direct", direct_key: null }, error: null } : nothing),
      rpc: () => query(nothing),
      storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) },
    }),
  };
});

import { POST } from "./route";

const send = (body: unknown) =>
  POST(new Request("https://chat.test/api", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ conversationId: "c1" }),
  });
const file = { path: "me/c1/a.pdf", name: "a.pdf", size: 5, type: "application/pdf" };

beforeEach(() => vi.clearAllMocks());

describe("a message with an uploaded file", () => {
  it("is saved with the size storage reports, not the one the browser says", async () => {
    checkStoredUpload.mockResolvedValue({ ok: true, size: 9_000_000, type: "application/pdf" });

    expect((await send({ file })).status).toBe(201);
    expect(checkStoredUpload).toHaveBeenCalledWith(expect.anything(), "message-files", "me/c1/a.pdf");
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ file_size: 9_000_000, file_type: "application/pdf" }));
  });

  it.each([
    ["file", { file }],
    ["photo", { imagePath: "me/c1/a.png" }],
  ])("is not saved when the %s isn't there or isn't allowed", async (_what, body) => {
    checkStoredUpload.mockResolvedValue({ ok: false, message: "The upload did not finish. Try again." });

    expect((await send(body)).status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it("can't pass one kind of file off as another", async () => {
    checkStoredUpload.mockResolvedValue({ ok: true, size: 5, type: "video/mp4" });

    expect((await send({ file })).status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it("asks storage nothing for plain text", async () => {
    expect((await send({ text: "Hello" })).status).toBe(201);
    expect(checkStoredUpload).not.toHaveBeenCalled();
  });
});
