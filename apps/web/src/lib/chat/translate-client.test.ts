import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  loadAutoTranslate,
  rememberTranslateLanguage,
  requestTranslation,
  requestTranslations,
  saveAutoTranslate,
  translateMenuLanguages,
} from "./translate-client";

let fetchMock: ReturnType<typeof vi.fn>;

const reply = (status: number, body: unknown) => fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
const sent = () => fetchMock.mock.calls[0] as [string, RequestInit | undefined];

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("requestTranslation", () => {
  it("asks for the language I picked", async () => {
    reply(200, { success: true, data: { text: "À demain", to: "fr" } });

    await expect(requestTranslation("c1", "m1", "fr")).resolves.toEqual({ ok: true, text: "À demain" });

    const [url, init] = sent();
    expect(url).toBe("/api/conversations/c1/messages/m1/translate");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ to: "fr" });
  });

  it("explains a limit, a refusal and anything else in words", async () => {
    reply(429, { success: false });
    await expect(requestTranslation("c1", "m1", "km")).resolves.toEqual({
      ok: false,
      message: "You translated too many messages. Please try again later.",
    });

    reply(422, { success: false });
    await expect(requestTranslation("c1", "m1", "km")).resolves.toEqual({ ok: false, message: "This message can't be translated." });

    fetchMock.mockRejectedValue(new TypeError("offline"));
    await expect(requestTranslation("c1", "m1", "km")).resolves.toEqual({
      ok: false,
      message: "Could not translate the message. Please try again.",
    });
  });
});

describe("requestTranslations", () => {
  it("asks for a batch and hands back each translation by message", async () => {
    reply(200, { success: true, data: { translations: [{ messageId: "m1", text: "Bonjour" }], limited: true } });

    const answer = await requestTranslations("c1", ["m1", "m2"], { from: "es", to: "fr" });

    expect(answer).toEqual({ ok: true, translations: new Map([["m1", "Bonjour"]]), limited: true });
    const [url, init] = sent();
    expect(url).toBe("/api/conversations/c1/translations");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ messageIds: ["m1", "m2"], to: "fr", from: "es" });
  });

  it("fails quietly: the messages stay as they are", async () => {
    reply(500, { success: false });
    await expect(requestTranslations("c1", ["m1"], { from: null, to: "fr" })).resolves.toEqual({ ok: false });

    fetchMock.mockRejectedValue(new TypeError("offline"));
    await expect(requestTranslations("c1", ["m1"], { from: null, to: "fr" })).resolves.toEqual({ ok: false });
  });
});

describe("auto-translate setting", () => {
  it("loads it for a chat", async () => {
    reply(200, { success: true, data: { from: null, to: "km" } });
    await expect(loadAutoTranslate("c1")).resolves.toEqual({ ok: true, setting: { from: null, to: "km" } });
    expect(sent()[0]).toBe("/api/conversations/c1/translations/settings");

    reply(200, { success: true, data: null });
    await expect(loadAutoTranslate("c1")).resolves.toEqual({ ok: true, setting: null });

    reply(500, { success: false });
    await expect(loadAutoTranslate("c1")).resolves.toEqual({ ok: false });
  });

  it("turns it on with PUT and off with DELETE", async () => {
    reply(200, { success: true, data: { from: "km", to: "fr" } });
    await expect(saveAutoTranslate("c1", { from: "km", to: "fr" })).resolves.toEqual({ ok: true, setting: { from: "km", to: "fr" } });
    expect(sent()[1]?.method).toBe("PUT");
    expect(JSON.parse(String(sent()[1]?.body))).toEqual({ from: "km", to: "fr" });

    fetchMock.mockClear();
    reply(200, { success: true, data: null });
    await expect(saveAutoTranslate("c1", null)).resolves.toEqual({ ok: true, setting: null });
    expect(sent()[1]?.method).toBe("DELETE");
  });

  it("explains why it couldn't be changed", async () => {
    reply(503, { success: false });
    await expect(saveAutoTranslate("c1", { from: null, to: "km" })).resolves.toEqual({
      ok: false,
      message: "Auto-translate isn't ready yet. Please try again later.",
    });

    reply(500, { success: false });
    await expect(saveAutoTranslate("c1", null)).resolves.toEqual({ ok: false, message: "Could not change auto-translate. Please try again." });
  });
});

describe("languages in the message menu", () => {
  it("lists the language I used last first", () => {
    expect(translateMenuLanguages()).toEqual(["km", "en", "fr", "es", "pt-BR"]);

    rememberTranslateLanguage("es");

    expect(translateMenuLanguages()).toEqual(["es", "km", "en", "fr", "pt-BR"]);
  });

  it("ignores something stored that isn't one of its languages", () => {
    window.localStorage.setItem("chat:translate-to", "de");

    expect(translateMenuLanguages()).toEqual(["km", "en", "fr", "es", "pt-BR"]);
  });
});
