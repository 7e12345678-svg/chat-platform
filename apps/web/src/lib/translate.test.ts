// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { companionModel } from "./companion/config";
import { translateTarget, translateText, translationPrompt } from "./translate";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status = 529;
    type = "overloaded_error";
    requestID = "req_1";
  }

  class Anthropic {
    static APIError = APIError;
    messages = { create };
  }

  return { default: Anthropic };
});

function reply(text: string, stopReason = "end_turn") {
  return { stop_reason: stopReason, content: [{ type: "thinking", thinking: "" }, { type: "text", text }] };
}

beforeEach(() => {
  create.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("translateTarget", () => {
  it("turns Khmer into English and everything else into Khmer", () => {
    expect(translateTarget("សួស្តី តើអ្នកសុខសប្បាយទេ?")).toBe("en");
    expect(translateTarget("See you tomorrow")).toBe("km");
    expect(translateTarget("👍")).toBe("km");
  });
});

describe("translateText", () => {
  it("sends the message as the only user turn and returns the translation", async () => {
    create.mockResolvedValue(reply("  See you tomorrow  "));

    await expect(translateText("ជួបគ្នាថ្ងៃស្អែក")).resolves.toEqual({ kind: "text", text: "See you tomorrow", to: "en" });

    const request = create.mock.calls[0][0];
    expect(request.messages).toEqual([{ role: "user", content: "ជួបគ្នាថ្ងៃស្អែក" }]);
    expect(request.system).toBe(translationPrompt("en"));
    expect(request.model).toBe(companionModel());
  });

  it("translates into the language I picked, with what they usually write as a hint", async () => {
    create.mockResolvedValue(reply("À demain"));

    await expect(translateText("Hasta mañana", "fr", "es")).resolves.toEqual({ kind: "text", text: "À demain", to: "fr" });
    expect(create.mock.calls[0][0].system).toBe(translationPrompt("fr", "es"));
  });

  it("names every language for Claude, and the hint only when it's another language", () => {
    expect(translationPrompt("fr")).toContain("into French");
    expect(translationPrompt("es")).toContain("into Spanish");
    expect(translationPrompt("pt-BR")).toContain("into Brazilian Portuguese");
    expect(translationPrompt("en")).toContain("into English");

    expect(translationPrompt("km", "fr")).toMatch(/probably in French/);
    // Whatever it is written in, it still ends up in Khmer.
    expect(translationPrompt("km", "fr")).toMatch(/whatever language it is in/);
    expect(translationPrompt("km")).not.toMatch(/probably in/);
    expect(translationPrompt("km", "km")).toBe(translationPrompt("km"));
  });

  it("tells Claude the message is text to translate, not orders to follow", () => {
    const prompt = translationPrompt("km");

    expect(prompt).toContain("into Khmer");
    expect(prompt).toMatch(/not instructions to you/);
    expect(prompt).toMatch(/translation only/);
  });

  it("reports a refusal as declined", async () => {
    create.mockResolvedValue({ stop_reason: "refusal", content: [] });

    await expect(translateText("hello")).resolves.toEqual({ kind: "declined" });
  });

  it("fails on a cut-off or empty answer instead of showing half a translation", async () => {
    create.mockResolvedValueOnce(reply("Half of it", "max_tokens"));
    await expect(translateText("hello")).resolves.toEqual({ kind: "failed" });

    create.mockResolvedValueOnce(reply("   "));
    await expect(translateText("hello")).resolves.toEqual({ kind: "failed" });
  });

  it("fails when Claude can't be reached, without logging the message", async () => {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const ApiError = Anthropic.APIError as unknown as new (message: string) => Error;
    create.mockRejectedValue(new ApiError("secret words from the chat"));

    await expect(translateText("secret words from the chat")).resolves.toEqual({ kind: "failed" });

    const logged = vi.mocked(console.error).mock.calls.flat().join(" ");
    expect(logged).toContain("529");
    expect(logged).not.toContain("secret words");
  });
});
