// @vitest-environment node
import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/test/fakeSupabase";

import { sourceHash, translatableText, translateMessages } from "./translations";

const { translateText } = vi.hoisted(() => ({ translateText: vi.fn() }));

vi.mock("@/lib/translate", () => ({ translateText }));

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** message_translations answers `kept` to reads; writes succeed unless told otherwise. */
function database({ kept = [] as unknown[], readError = null as FakeResult["error"], writeError = null as FakeResult["error"] } = {}) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "message_translations" && query.operation === "select") {
      return { data: readError ? null : kept, error: readError };
    }

    return { data: null, error: query.operation === "upsert" ? writeError : null };
  });

  return { supabase: fake.client as unknown as SupabaseClient, calls: fake.calls };
}

const writes = (calls: FakeQuery[]) => calls.filter((query) => query.operation === "upsert");

beforeEach(() => {
  translateText.mockReset();
  translateText.mockImplementation(async (text: string, to: string) => ({ kind: "text", text: `${to}:${text}`, to }));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("translatableText", () => {
  it("is the text people wrote", () => {
    expect(translatableText({ id: "m1", content: "  Hasta mañana  ", deleted_at: null })).toBe("Hasta mañana");
  });

  it("is nothing for a deleted or empty message", () => {
    expect(translatableText(null)).toBeNull();
    expect(translatableText({ id: "m1", content: "Hola", deleted_at: "2026-12-23T00:00:00Z" })).toBeNull();
    expect(translatableText({ id: "m1", content: "   ", deleted_at: null })).toBeNull();
    expect(translatableText({ id: "m1", content: null, deleted_at: null })).toBeNull();
  });

  it("is nothing for a sticker, GIF, poll, call or place: their text is only a preview", () => {
    const base = { id: "m1", content: "📊 Lunch?", deleted_at: null };

    expect(translatableText({ ...base, sticker: "🔥" })).toBeNull();
    expect(translatableText({ ...base, gif_url: "https://media.tenor.com/a.gif" })).toBeNull();
    expect(translatableText({ ...base, has_poll: true })).toBeNull();
    expect(translatableText({ ...base, call_info: { kind: "voice" } })).toBeNull();
    expect(translatableText({ ...base, location: { lat: 11.5, lng: 104.9 } })).toBeNull();
  });
});

describe("sourceHash", () => {
  it("is the SHA-256 of the text", () => {
    expect(sourceHash("Hola")).toBe(sha("Hola"));
    expect(sourceHash("Hola")).toMatch(/^[0-9a-f]{64}$/);
    expect(sourceHash("Hola")).not.toBe(sourceHash("Hola!"));
  });
});

describe("translateMessages", () => {
  const allowClaude = vi.fn(async () => true);

  beforeEach(() => {
    allowClaude.mockClear();
    allowClaude.mockResolvedValue(true);
  });

  it("answers from kept translations without asking Claude or the limit", async () => {
    const { supabase, calls } = database({ kept: [{ message_id: "m1", source_hash: sha("Hola"), content: "Bonjour" }] });

    const answer = await translateMessages(supabase, [{ id: "m1", text: "Hola" }], "fr", { allowClaude });

    expect(answer).toEqual({ results: new Map([["m1", { kind: "text", text: "Bonjour" }]]), limited: false });
    expect(translateText).not.toHaveBeenCalled();
    expect(allowClaude).not.toHaveBeenCalled();
    // Only this language, only these messages.
    expect(calls[0].filters).toEqual(expect.arrayContaining([["eq", "language", "fr"], ["in", "message_id", ["m1"]]]));
  });

  it("translates the rest with Claude, with the hint, and keeps them in one write", async () => {
    const { supabase, calls } = database();

    const answer = await translateMessages(
      supabase,
      [
        { id: "m1", text: "Hola" },
        { id: "m2", text: "Adiós" },
      ],
      "fr",
      { from: "es", allowClaude },
    );

    expect(answer.results).toEqual(
      new Map([
        ["m1", { kind: "text", text: "fr:Hola" }],
        ["m2", { kind: "text", text: "fr:Adiós" }],
      ]),
    );
    expect(translateText).toHaveBeenCalledWith("Hola", "fr", "es");
    expect(allowClaude).toHaveBeenCalledTimes(1);

    const [write] = writes(calls);
    expect(write.table).toBe("message_translations");
    expect(write.options).toEqual({ onConflict: "message_id,language" });
    expect(write.payload).toEqual([
      expect.objectContaining({ message_id: "m1", language: "fr", source_hash: sha("Hola"), content: "fr:Hola" }),
      expect.objectContaining({ message_id: "m2", language: "fr", source_hash: sha("Adiós"), content: "fr:Adiós" }),
    ]);
  });

  it("asks again when the kept translation was made from older text", async () => {
    const { supabase } = database({ kept: [{ message_id: "m1", source_hash: sha("Hola"), content: "Bonjour" }] });

    const answer = await translateMessages(supabase, [{ id: "m1", text: "Hola, ¿qué tal?" }], "fr", { allowClaude });

    expect(answer.results.get("m1")).toEqual({ kind: "text", text: "fr:Hola, ¿qué tal?" });
  });

  it("doesn't pay Claude for what has no words or is Khmer already: it comes back as it is", async () => {
    const { supabase, calls } = database();

    const answer = await translateMessages(
      supabase,
      [
        { id: "m1", text: "👍" },
        { id: "m2", text: "សួស្តី" },
      ],
      "km",
      { allowClaude },
    );

    expect(answer.results).toEqual(
      new Map([
        ["m1", { kind: "text", text: "👍" }],
        ["m2", { kind: "text", text: "សួស្តី" }],
      ]),
    );
    expect(translateText).not.toHaveBeenCalled();
    expect(allowClaude).not.toHaveBeenCalled();
    expect(writes(calls)).toEqual([]);
  });

  it("stops before Claude when the limit says no, and still gives what it has", async () => {
    allowClaude.mockResolvedValue(false);
    const { supabase, calls } = database({ kept: [{ message_id: "m1", source_hash: sha("Hola"), content: "Bonjour" }] });

    const answer = await translateMessages(
      supabase,
      [
        { id: "m1", text: "Hola" },
        { id: "m2", text: "Adiós" },
      ],
      "fr",
      { allowClaude },
    );

    expect(answer).toEqual({ results: new Map([["m1", { kind: "text", text: "Bonjour" }]]), limited: true });
    expect(translateText).not.toHaveBeenCalled();
    expect(writes(calls)).toEqual([]);
  });

  it("gives back refusals and failures but keeps only real translations", async () => {
    translateText.mockImplementation(async (text: string) =>
      text === "no" ? { kind: "declined" } : text === "broken" ? { kind: "failed" } : { kind: "text", text: "ok", to: "en" },
    );
    const { supabase, calls } = database();

    const answer = await translateMessages(
      supabase,
      [
        { id: "m1", text: "no" },
        { id: "m2", text: "broken" },
        { id: "m3", text: "bien" },
      ],
      "en",
      { allowClaude },
    );

    expect(answer.results.get("m1")).toEqual({ kind: "declined" });
    expect(answer.results.get("m2")).toEqual({ kind: "failed" });
    expect(answer.results.get("m3")).toEqual({ kind: "text", text: "ok" });
    expect(writes(calls)[0].payload).toEqual([expect.objectContaining({ message_id: "m3", content: "ok" })]);
  });

  it("works before the migration: translates without keeping, quietly", async () => {
    const missing = { message: "Could not find the table 'public.message_translations'", code: "PGRST205" };
    const { supabase } = database({ readError: missing, writeError: missing });

    const answer = await translateMessages(supabase, [{ id: "m1", text: "Hola" }], "en", { allowClaude });

    expect(answer.results.get("m1")).toEqual({ kind: "text", text: "en:Hola" });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("says so when the kept translations can't be read or written, without the messages", async () => {
    const broken = { message: "connection reset", code: "08006" };
    const { supabase } = database({ readError: broken, writeError: broken });

    const answer = await translateMessages(supabase, [{ id: "m1", text: "secret plan" }], "en", { allowClaude });

    expect(answer.results.get("m1")).toEqual({ kind: "text", text: "en:secret plan" });
    expect(console.error).toHaveBeenCalledTimes(2);
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).not.toContain("secret plan");
  });

  it("asks Claude for at most 5 messages at a time", async () => {
    let running = 0;
    let most = 0;
    translateText.mockImplementation(async (text: string) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((done) => setTimeout(done, 1));
      running -= 1;
      return { kind: "text", text: `en:${text}`, to: "en" };
    });
    const { supabase } = database();
    const messages = Array.from({ length: 12 }, (_, index) => ({ id: `m${index}`, text: `hola ${index}` }));

    const answer = await translateMessages(supabase, messages, "en", { allowClaude });

    expect(answer.results.size).toBe(12);
    expect(translateText).toHaveBeenCalledTimes(12);
    expect(most).toBe(5);
  });
});
