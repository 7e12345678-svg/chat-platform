import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AutoTranslate } from "./translate-shared";
import { useAutoTranslateSetting, useAutoTranslations, type AutoTranslatable } from "./useAutoTranslate";

const ID = (n: number) => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;

const other = (n: number, text: string, extra: Partial<AutoTranslatable> = {}): AutoTranslatable => ({
  id: ID(n),
  sender: "other",
  text,
  ...extra,
});

let fetchMock: ReturnType<typeof vi.fn>;
/** POST …/translations: what each message id becomes ("" = left out). */
let translated: Record<string, string>;
let batches: { messageIds: string[]; to: string; from: string | null }[];
let holdBatches: (() => void)[] | null;

const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    await new Promise((done) => setTimeout(done, 0));
  });

beforeEach(() => {
  translated = {};
  batches = [];
  holdBatches = null;
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";

    if (url.endsWith("/translations") && method === "POST") {
      const body = JSON.parse(String(init?.body));
      batches.push(body);
      if (holdBatches) await new Promise<void>((done) => holdBatches!.push(done));
      const translations = (body.messageIds as string[])
        .filter((id) => translated[id])
        .map((id) => ({ messageId: id, text: translated[id] }));
      return new Response(JSON.stringify({ success: true, data: { translations, limited: false } }), { status: 200 });
    }

    if (url.endsWith("/translations/settings")) {
      if (method === "GET") return new Response(JSON.stringify({ success: true, data: { from: null, to: "fr" } }), { status: 200 });
      if (method === "PUT") return new Response(JSON.stringify({ success: true, data: JSON.parse(String(init?.body)) }), { status: 200 });
      if (method === "DELETE") return new Response(JSON.stringify({ success: true, data: null }), { status: 200 });
    }

    return new Response("{}", { status: 500 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useAutoTranslations", () => {
  const toFrench: AutoTranslate = { from: null, to: "fr" };

  it("does nothing while auto-translate is off", async () => {
    const { result } = renderHook(() => useAutoTranslations("c1", [other(1, "Hola")], null));
    await settle();

    expect(result.current(other(1, "Hola"))).toBeNull();
    expect(batches).toEqual([]);
  });

  it("translates the others' messages, and shows them as translating until then", async () => {
    translated = { [ID(1)]: "Bonjour" };
    holdBatches = [];
    const messages = [other(1, "Hola"), { ...other(2, "Mine"), sender: "me" as const }];

    const { result } = renderHook(() => useAutoTranslations("c1", messages, { from: "es", to: "fr" }));
    await settle();

    expect(result.current(messages[0])).toEqual({ state: "translating" });
    // Never my own messages.
    expect(result.current(messages[1])).toBeNull();
    expect(batches).toEqual([{ messageIds: [ID(1)], to: "fr", from: "es" }]);

    holdBatches.forEach((release) => release());
    holdBatches = null;
    await settle();

    expect(result.current(messages[0])).toEqual({ state: "translated", text: "Bonjour" });
  });

  it("leaves out what can't or needn't be translated", async () => {
    const messages = [
      other(1, "Hola", { deleted: true }),
      other(2, "📊 ¿Almuerzo?", { poll: {} }),
      other(3, "", { sticker: "🔥" }),
      other(4, "👍"),
      other(5, "Hola", { event: {} }),
      { ...other(6, "Hola"), id: "temp-6" },
    ];

    const { result } = renderHook(() => useAutoTranslations("c1", messages, toFrench));
    await settle();

    expect(batches).toEqual([]);
    for (const message of messages) expect(result.current(message)).toBeNull();
  });

  it("shows the message as it is when the translation says the same, or there is none", async () => {
    translated = { [ID(1)]: "salut  " };
    const messages = [other(1, "Salut"), other(2, "Hola")];

    const { result } = renderHook(() => useAutoTranslations("c1", messages, toFrench));
    await settle();

    expect(result.current(messages[0])).toBeNull();
    expect(result.current(messages[1])).toBeNull();
  });

  it("asks for the newest 20 first, one batch at a time", async () => {
    holdBatches = [];
    const messages = Array.from({ length: 25 }, (_, index) => other(index + 1, `Hola ${index + 1}`));

    renderHook(() => useAutoTranslations("c1", messages, toFrench));
    await settle();

    expect(batches).toHaveLength(1);
    expect(batches[0].messageIds).toHaveLength(20);
    expect(batches[0].messageIds[0]).toBe(ID(25));
    expect(batches[0].messageIds).not.toContain(ID(5));

    holdBatches.forEach((release) => release());
    holdBatches = null;
    await settle();

    expect(batches).toHaveLength(2);
    expect(batches[1].messageIds).toEqual([ID(5), ID(4), ID(3), ID(2), ID(1)]);
  });

  it("translates a new message as it arrives, and again after an edit", async () => {
    translated = { [ID(1)]: "Bonjour" };
    const { result, rerender } = renderHook(({ messages }) => useAutoTranslations("c1", messages, toFrench), {
      initialProps: { messages: [other(1, "Hola")] },
    });
    await settle();

    translated[ID(2)] = "Au revoir";
    rerender({ messages: [other(1, "Hola"), other(2, "Adiós")] });
    await settle();
    expect(batches.map((batch) => batch.messageIds)).toEqual([[ID(1)], [ID(2)]]);
    expect(result.current(other(2, "Adiós"))).toEqual({ state: "translated", text: "Au revoir" });

    translated[ID(1)] = "Bonjour à tous";
    rerender({ messages: [other(1, "Hola a todos"), other(2, "Adiós")] });
    expect(result.current(other(1, "Hola a todos"))).toEqual({ state: "translating" });
    await settle();
    expect(result.current(other(1, "Hola a todos"))).toEqual({ state: "translated", text: "Bonjour à tous" });
  });

  it("starts over in the new language, and ignores answers meant for another chat", async () => {
    translated = { [ID(1)]: "Bonjour" };
    holdBatches = [];
    const messages = [other(1, "Hola")];
    const { result, rerender } = renderHook(({ id, setting }) => useAutoTranslations(id, messages, setting), {
      initialProps: { id: "c1", setting: toFrench },
    });
    await settle();

    rerender({ id: "c2", setting: { from: null, to: "km" } });
    await settle();
    expect(batches.map((batch) => [batch.to, batch.messageIds.length])).toEqual([
      ["fr", 1],
      ["km", 1],
    ]);

    translated = { [ID(1)]: "សួស្តី" };
    holdBatches.forEach((release) => release());
    holdBatches = null;
    await settle();

    expect(result.current(messages[0])).toEqual({ state: "translated", text: "សួស្តី" });
  });

  it("shows the original when the translations can't be fetched", async () => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
    const messages = [other(1, "Hola")];

    const { result } = renderHook(() => useAutoTranslations("c1", messages, toFrench));
    await settle();

    expect(result.current(messages[0])).toBeNull();
  });
});

describe("useAutoTranslateSetting", () => {
  it("loads my setting for the open chat", async () => {
    const { result } = renderHook(() => useAutoTranslateSetting("c1", true));
    await settle();

    expect(result.current.setting).toEqual({ from: null, to: "fr" });
    expect(fetchMock).toHaveBeenCalledWith("/api/conversations/c1/translations/settings");
  });

  it("doesn't ask where it isn't offered", async () => {
    const { result } = renderHook(() => useAutoTranslateSetting("c1", false));
    await settle();

    expect(result.current.setting).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("turns it on, changes it and turns it off", async () => {
    const { result } = renderHook(() => useAutoTranslateSetting("c1", true));
    await settle();

    await act(async () => {
      await expect(result.current.save({ from: "km", to: "en" })).resolves.toBeNull();
    });
    expect(result.current.setting).toEqual({ from: "km", to: "en" });

    await act(async () => {
      await expect(result.current.save(null)).resolves.toBeNull();
    });
    expect(result.current.setting).toBeNull();
  });

  it("keeps what it had and says why when saving fails", async () => {
    const { result } = renderHook(() => useAutoTranslateSetting("c1", true));
    await settle();
    fetchMock.mockImplementation(async () => new Response("{}", { status: 503 }));

    await act(async () => {
      await expect(result.current.save(null)).resolves.toBe("Auto-translate isn't ready yet. Please try again later.");
    });
    expect(result.current.setting).toEqual({ from: null, to: "fr" });
  });

  it("shows only this chat's setting after switching chats", async () => {
    const { result, rerender } = renderHook(({ id }) => useAutoTranslateSetting(id, true), { initialProps: { id: "c1" } });
    await settle();

    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: null }), { status: 200 }));
    rerender({ id: "c2" });

    expect(result.current.setting).toBeNull();
    await settle();
    expect(result.current.setting).toBeNull();
  });
});
