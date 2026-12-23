// @vitest-environment node
import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

const { requireUser, companionReady, sharedRateLimitResponse, translateText, createSupabaseAdminClient } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  companionReady: vi.fn(),
  sharedRateLimitResponse: vi.fn(),
  translateText: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser }));
vi.mock("@/lib/companion/config", () => ({ companionReady }));
vi.mock("@/lib/rate-limit", () => ({ sharedRateLimitResponse }));
vi.mock("@/lib/translate", () => ({ translateText }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient }));

type Row = Record<string, unknown> | null;

/** conversation_members and messages, each answering one maybeSingle(). */
function database({ member = { conversation_id: "c1", role: "member" } as Row, message = { id: "m1", content: "ជួបគ្នាថ្ងៃស្អែក", deleted_at: null } as Row } = {}) {
  const queried: Record<string, unknown[][]> = {};

  createSupabaseAdminClient.mockReturnValue({
    from: (table: string) => {
      const calls: unknown[][] = [];
      queried[table] = calls;
      const chain = {
        select: (...args: unknown[]) => (calls.push(["select", ...args]), chain),
        eq: (...args: unknown[]) => (calls.push(["eq", ...args]), chain),
        maybeSingle: async () => ({ data: table === "messages" ? message : member, error: null }),
      };
      return chain;
    },
  });

  return queried;
}

const context = { params: Promise.resolve({ conversationId: "c1", messageId: "m1" }) };
const call = () => POST(new Request("http://localhost/api", { method: "POST" }), context);

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ id: "u1" });
  companionReady.mockReturnValue(true);
  sharedRateLimitResponse.mockResolvedValue(null);
  translateText.mockResolvedValue({ kind: "text", text: "See you tomorrow", to: "en" });
});

describe("POST /messages/[messageId]/translate", () => {
  it("translates a message in my chat", async () => {
    const queried = database();

    const response = await call();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true, data: { text: "See you tomorrow", to: "en" } });
    expect(translateText).toHaveBeenCalledWith("ជួបគ្នាថ្ងៃស្អែក");
    // The message must belong to this chat.
    expect(queried.messages).toEqual(expect.arrayContaining([["eq", "id", "m1"], ["eq", "conversation_id", "c1"]]));
  });

  it("needs a signed-in person", async () => {
    requireUser.mockResolvedValue(null);

    expect((await call()).status).toBe(401);
    expect(translateText).not.toHaveBeenCalled();
  });

  it("says it isn't available yet without a Claude key", async () => {
    companionReady.mockReturnValue(false);
    database();

    expect((await call()).status).toBe(503);
    expect(translateText).not.toHaveBeenCalled();
  });

  it("is rate limited per person", async () => {
    sharedRateLimitResponse.mockResolvedValue(NextResponse.json({ success: false }, { status: 429 }));
    database();

    expect((await call()).status).toBe(429);
    expect(sharedRateLimitResponse).toHaveBeenCalledWith("translate", "u1");
    expect(translateText).not.toHaveBeenCalled();
  });

  it("won't translate messages from a chat I'm not in", async () => {
    database({ member: null });

    expect((await call()).status).toBe(403);
    expect(translateText).not.toHaveBeenCalled();
  });

  it("has nothing to translate in a missing, deleted or empty message", async () => {
    for (const message of [null, { id: "m1", content: "hi", deleted_at: "2026-12-22T00:00:00Z" }, { id: "m1", content: "  ", deleted_at: null }]) {
      database({ message });
      expect((await call()).status).toBe(404);
    }

    expect(translateText).not.toHaveBeenCalled();
  });

  it("explains a refusal and a failure differently", async () => {
    database();
    translateText.mockResolvedValueOnce({ kind: "declined" });
    expect((await call()).status).toBe(422);

    database();
    translateText.mockResolvedValueOnce({ kind: "failed" });
    expect((await call()).status).toBe(502);
  });
});
