import { describe, expect, it } from "vitest";

import { isAllowedGifUrl, isAllowedSticker } from "./rich";
import { PollInputSchema } from "./rich-schemas";

describe("isAllowedSticker", () => {
  it("accepts only stickers from the built-in packs", () => {
    expect(isAllowedSticker("🎉")).toBe(true);
    expect(isAllowedSticker("hello")).toBe(false);
    expect(isAllowedSticker("🎉🎉")).toBe(false);
    expect(isAllowedSticker(42)).toBe(false);
  });
});

describe("isAllowedGifUrl", () => {
  it("accepts https Tenor media URLs only", () => {
    expect(isAllowedGifUrl("https://media.tenor.com/abc/cat.gif")).toBe(true);
    expect(isAllowedGifUrl("http://media.tenor.com/abc/cat.gif")).toBe(false);
    expect(isAllowedGifUrl("https://evil.example/cat.gif")).toBe(false);
    expect(isAllowedGifUrl("https://media.tenor.com.evil.example/cat.gif")).toBe(false);
    expect(isAllowedGifUrl("https://user@media.tenor.com/cat.gif")).toBe(false);
    expect(isAllowedGifUrl("javascript:alert(1)")).toBe(false);
  });
});

describe("PollInputSchema", () => {
  it("trims and accepts a valid poll", () => {
    expect(PollInputSchema.parse({ question: " Q? ", options: [" a ", "b"] })).toEqual({
      question: "Q?",
      options: ["a", "b"],
      allowMultiple: false,
    });
  });

  it("rejects too few, too many or duplicate options", () => {
    expect(PollInputSchema.safeParse({ question: "Q", options: ["a"] }).success).toBe(false);
    expect(
      PollInputSchema.safeParse({ question: "Q", options: Array.from({ length: 11 }, (_, i) => `o${i}`) }).success,
    ).toBe(false);
    expect(PollInputSchema.safeParse({ question: "Q", options: ["A", "a"] }).success).toBe(false);
  });
});
