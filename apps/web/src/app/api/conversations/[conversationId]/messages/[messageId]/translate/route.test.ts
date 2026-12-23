// @vitest-environment node
import { createHash } from "node:crypto";

import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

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
// Only Claude is faked: which language a message goes to is real.
vi.mock("@/lib/translate", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/translate")>()), translateText }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient }));

type Row = Record<string, unknown> | null;

const TEXT = "ជួបគ្នាថ្ងៃស្អែក";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** The member row, the message, and kept translations (message_translations). */
function database({
  member = { conversation_id: "c1", role: "member" } as Row,
  message = { id: "m1", content: TEXT, deleted_at: null } as Row,
  kept = [] as unknown[],
  keptError = null as { message: string; code?: string } | null,
} = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "conversation_members") return { data: member, error: null };
    if (query.table === "messages") return { data: message, error: null };
    if (query.table === "message_translations" && query.operation === "select") return { data: keptError ? null : kept, error: keptError };
    return { data: null, error: keptError };
  });

  createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake.calls;
}

const context = { params: Promise.resolve({ conversationId: "c1", messageId: "m1" }) };
const call = (body?: unknown) =>
  POST(
    new Request("http://localhost/api", {
      method: "POST",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    }),
    context,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  requireUser.mockResolvedValue({ id: "u1" });
  companionReady.mockReturnValue(true);
  sharedRateLimitResponse.mockResolvedValue(null);
  translateText.mockResolvedValue({ kind: "text", text: "See you tomorrow", to: "en" });
});

describe("POST /messages/[messageId]/translate", () => {
  it("translates a message in my chat", async () => {
    const calls = database();

    const response = await call();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true, data: { text: "See you tomorrow", to: "en" } });
    // Without a language picked: Khmer becomes English.
    expect(translateText).toHaveBeenCalledWith(TEXT, "en", null);
    // The message must belong to this chat.
    const load = calls.find((query) => query.table === "messages");
    expect(load?.filters).toEqual(expect.arrayContaining([["eq", "id", "m1"], ["eq", "conversation_id", "c1"]]));
  });

  it("translates into the language I picked", async () => {
    database();
    translateText.mockResolvedValue({ kind: "text", text: "À demain", to: "fr" });

    const response = await call({ to: "fr" });

    await expect(response.json()).resolves.toEqual({ success: true, data: { text: "À demain", to: "fr" } });
    expect(translateText).toHaveBeenCalledWith(TEXT, "fr", null);
  });

  it("won't take a language it doesn't offer", async () => {
    database();

    expect((await call({ to: "de" })).status).toBe(400);
    expect(translateText).not.toHaveBeenCalled();
  });

  it("answers from the kept translation without asking Claude or counting it", async () => {
    database({ kept: [{ message_id: "m1", source_hash: sha(TEXT), content: "See you tomorrow!" }] });

    const response = await call({ to: "en" });

    await expect(response.json()).resolves.toEqual({ success: true, data: { text: "See you tomorrow!", to: "en" } });
    expect(translateText).not.toHaveBeenCalled();
    expect(sharedRateLimitResponse).not.toHaveBeenCalled();
  });

  it("keeps a new translation for next time", async () => {
    const calls = database();

    await call({ to: "en" });

    const write = calls.find((query) => query.operation === "upsert");
    expect(write?.table).toBe("message_translations");
    expect(write?.payload).toEqual([expect.objectContaining({ message_id: "m1", language: "en", source_hash: sha(TEXT), content: "See you tomorrow" })]);
  });

  it("still translates before the migration is run", async () => {
    database({ keptError: { message: "Could not find the table", code: "PGRST205" } });

    expect((await call({ to: "en" })).status).toBe(200);
    expect(console.error).not.toHaveBeenCalled();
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

  it("has nothing to translate in a sticker, poll, call or place (only a preview is text)", async () => {
    for (const extra of [{ sticker: "🔥" }, { has_poll: true }, { call_info: { kind: "voice" } }, { location: { lat: 1, lng: 2 } }]) {
      database({ message: { id: "m1", content: "📊 Lunch?", deleted_at: null, ...extra } });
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
