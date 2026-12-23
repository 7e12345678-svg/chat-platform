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
vi.mock("@/lib/translate", () => ({ translateText }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient }));

const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const ID3 = "33333333-3333-4333-8333-333333333333";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const textRow = (id: string, content: string) => ({ id, content, deleted_at: null });

/** The member row, the chat's messages, and kept translations. */
function database({
  member = { conversation_id: "c1", role: "member" } as Record<string, unknown> | null,
  messages = [textRow(ID1, "Hola"), textRow(ID2, "Adiós")] as unknown[],
  kept = [] as unknown[],
} = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "conversation_members") return { data: member, error: null };
    if (query.table === "messages") return { data: messages, error: null };
    if (query.table === "message_translations" && query.operation === "select") return { data: kept, error: null };
    return { data: null, error: null };
  });

  createSupabaseAdminClient.mockReturnValue(fake.client);
  return fake.calls;
}

const context = { params: Promise.resolve({ conversationId: "c1" }) };
const call = (body: unknown) =>
  POST(
    new Request("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    context,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  requireUser.mockResolvedValue({ id: "u1" });
  companionReady.mockReturnValue(true);
  sharedRateLimitResponse.mockResolvedValue(null);
  translateText.mockImplementation(async (text: string, to: string) => ({ kind: "text", text: `${to}:${text}`, to }));
});

describe("POST /api/conversations/[conversationId]/translations", () => {
  it("translates the messages I ask for into my language", async () => {
    database();

    const response = await call({ messageIds: [ID1, ID2], to: "fr", from: "es" });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      data: {
        translations: [
          { messageId: ID1, text: "fr:Hola" },
          { messageId: ID2, text: "fr:Adiós" },
        ],
        limited: false,
      },
    });
    expect(translateText).toHaveBeenCalledWith("Hola", "fr", "es");
    expect(sharedRateLimitResponse).toHaveBeenCalledWith("autoTranslate", "u1");
  });

  it("only looks at messages of this chat", async () => {
    const calls = database();

    await call({ messageIds: [ID1, ID2], to: "fr" });

    const load = calls.find((query) => query.table === "messages");
    expect(load?.filters).toEqual(expect.arrayContaining([["eq", "conversation_id", "c1"], ["in", "id", [ID1, ID2]]]));
  });

  it("leaves out missing and deleted messages, and stickers, polls, calls and places", async () => {
    database({
      messages: [
        textRow(ID1, "Hola"),
        { id: ID2, content: null, deleted_at: "2026-12-23T00:00:00Z" },
        { id: ID3, content: "📊 ¿Almuerzo?", deleted_at: null, has_poll: true },
      ],
    });

    const response = await call({ messageIds: [ID1, ID2, ID3, "44444444-4444-4444-8444-444444444444"], to: "en" });

    const { data } = await response.json();
    expect(data.translations).toEqual([{ messageId: ID1, text: "en:Hola" }]);
    expect(translateText).toHaveBeenCalledTimes(1);
  });

  it("answers kept translations without counting them against the limit", async () => {
    database({ messages: [textRow(ID1, "Hola")], kept: [{ message_id: ID1, source_hash: sha("Hola"), content: "Bonjour" }] });

    const { data } = await (await call({ messageIds: [ID1], to: "fr" })).json();

    expect(data).toEqual({ translations: [{ messageId: ID1, text: "Bonjour" }], limited: false });
    expect(translateText).not.toHaveBeenCalled();
    expect(sharedRateLimitResponse).not.toHaveBeenCalled();
  });

  it("gives what it has and says it was limited once I've translated too much", async () => {
    sharedRateLimitResponse.mockResolvedValue(NextResponse.json({ success: false }, { status: 429 }));
    database({ kept: [{ message_id: ID1, source_hash: sha("Hola"), content: "Bonjour" }] });

    const response = await call({ messageIds: [ID1, ID2], to: "fr" });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      data: { translations: [{ messageId: ID1, text: "Bonjour" }], limited: true },
    });
    expect(translateText).not.toHaveBeenCalled();
  });

  it("leaves out what Claude refused or couldn't do", async () => {
    translateText.mockImplementation(async (text: string) => (text === "Hola" ? { kind: "declined" } : { kind: "failed" }));
    database();

    const { data } = await (await call({ messageIds: [ID1, ID2], to: "fr" })).json();

    expect(data).toEqual({ translations: [], limited: false });
  });

  it("drops a hint that is the language I want", async () => {
    database({ messages: [textRow(ID1, "Hola")] });

    await call({ messageIds: [ID1], to: "fr", from: "fr" });

    expect(translateText).toHaveBeenCalledWith("Hola", "fr", null);
  });

  it("needs 1 to 20 message ids and languages it offers", async () => {
    database();
    const many = Array.from({ length: 21 }, (_, index) => `${String(index).padStart(8, "0")}-1111-4111-8111-111111111111`);

    for (const body of [
      {},
      { messageIds: [], to: "fr" },
      { messageIds: many, to: "fr" },
      { messageIds: ["m1"], to: "fr" },
      { messageIds: [ID1] },
      { messageIds: [ID1], to: "de" },
      { messageIds: [ID1], to: "fr", from: "xx" },
    ]) {
      expect((await call(body)).status).toBe(400);
    }

    expect(translateText).not.toHaveBeenCalled();
  });

  it("needs a signed-in person", async () => {
    requireUser.mockResolvedValue(null);

    expect((await call({ messageIds: [ID1], to: "fr" })).status).toBe(401);
  });

  it("says it isn't available yet without a Claude key", async () => {
    companionReady.mockReturnValue(false);

    expect((await call({ messageIds: [ID1], to: "fr" })).status).toBe(503);
  });

  it("won't translate messages from a chat I'm not in", async () => {
    database({ member: null });

    expect((await call({ messageIds: [ID1], to: "fr" })).status).toBe(403);
    expect(translateText).not.toHaveBeenCalled();
  });
});
