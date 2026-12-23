import { describe, expect, it } from "vitest";

import {
  isTranslateLanguage,
  LANGUAGE_LABELS,
  needsTranslation,
  sameText,
  TRANSLATE_LANGUAGES,
} from "./translate-shared";

describe("translation languages", () => {
  it("offers Khmer, English, French, Spanish and Brazilian Portuguese, each named in its own language", () => {
    expect(TRANSLATE_LANGUAGES).toEqual(["km", "en", "fr", "es", "pt-BR"]);
    expect(LANGUAGE_LABELS).toEqual({
      km: "ខ្មែរ",
      en: "English",
      fr: "Français",
      es: "Español",
      "pt-BR": "Português (Brasil)",
    });
  });

  it("knows its own languages and nothing else", () => {
    expect(isTranslateLanguage("pt-BR")).toBe(true);
    expect(isTranslateLanguage("km")).toBe(true);
    expect(isTranslateLanguage("pt")).toBe(false);
    expect(isTranslateLanguage("de")).toBe(false);
    expect(isTranslateLanguage(null)).toBe(false);
  });
});

describe("needsTranslation", () => {
  it("leaves out what has no words: emoji, numbers, a bare link", () => {
    expect(needsTranslation("👍🔥", "fr")).toBe(false);
    expect(needsTranslation("12:30 !!", "en")).toBe(false);
    expect(needsTranslation("  https://example.com/a?b=1  ", "km")).toBe(false);
    expect(needsTranslation("   ", "km")).toBe(false);
  });

  it("leaves Khmer alone when Khmer is wanted, but not a message that mixes in another language", () => {
    expect(needsTranslation("សួស្តី តើអ្នកសុខសប្បាយទេ? 😊", "km")).toBe(false);
    expect(needsTranslation("សួស្តី see you", "km")).toBe(true);
    expect(needsTranslation("សួស្តី", "fr")).toBe(true);
  });

  it("sends everything else to be translated (it can't tell English from French)", () => {
    expect(needsTranslation("See you tomorrow", "en")).toBe(true);
    expect(needsTranslation("À demain", "km")).toBe(true);
    expect(needsTranslation("Look: https://example.com", "es")).toBe(true);
  });
});

describe("sameText", () => {
  it("treats a translation that only differs in spaces or capitals as the message itself", () => {
    expect(sameText("See you  tomorrow\n", "see you tomorrow")).toBe(true);
    expect(sameText("See you tomorrow", "À demain")).toBe(false);
  });
});
