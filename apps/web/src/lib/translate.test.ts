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
