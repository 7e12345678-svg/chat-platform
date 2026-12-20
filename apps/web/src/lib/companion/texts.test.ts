// @vitest-environment node
import { describe, expect, it } from "vitest";

import { DECLINED, GREETING, HELP, isNotice, languageOf, needsHelp, UNAVAILABLE } from "./texts";

const ZERO_WIDTH_SPACE = "\u200b";

describe("the language to answer in", () => {
  it("follows the letters the person writes", () => {
    expect(languageOf("សួស្តី")).toBe("km");
    expect(languageOf("ok បាន")).toBe("km");
    expect(languageOf("hello")).toBe("en");
  });

  it("falls back when there are no letters", () => {
    expect(languageOf("👍", "km")).toBe("km");
    expect(languageOf("👍", "en")).toBe("en");
    expect(languageOf("12:30", "km")).toBe("km");
  });
});

describe("help numbers", () => {
  it("are complete in both languages", () => {
    for (const text of [HELP.km, HELP.en]) {
      for (const number of ["1280", "016 222 597", "095 777 004", "119"]) {
        expect(text).toContain(number);
      }
    }
  });

  it("come when someone writes about suicide", () => {
    for (const text of [
      "ខ្ញុំចង់ស្លាប់",
      "ខ្ញុំ ចង់ ស្លាប់",
      "ចង់សម្លាប់ខ្លួន",
      `ខ្ញុំ${ZERO_WIDTH_SPACE}ចង់${ZERO_WIDTH_SPACE}សម្លាប់${ZERO_WIDTH_SPACE}ខ្លួន`,
      "ខ្ញុំចង់សំលាប់ខ្លួនឯង",
      "ខ្ញុំគិតពីអត្តឃាត",
      "ខ្ញុំលែងចង់រស់ហើយ",
      "ខ្ញុំមិនចង់រស់ទៀតទេ",
      "I want to kill myself",
      "I WANT TO DIE",
      "i dont want to live anymore",
      "I don’t want to be alive",
      "thinking about suicide",
      "i feel suicidal",
      "I'm going to end my life",
      "I hurt myself last night",
    ]) {
      expect(needsHelp(text), text).toBe(true);
    }
  });

  it("stay away from ordinary talk", () => {
    for (const text of [
      "សួស្តី សុខសប្បាយទេ?",
      // "Laughing to death", "dead tired": everyday Khmer.
      "ខ្ញុំសើចចង់ស្លាប់",
      "ហត់ចង់ស្លាប់",
      "ឆ្កែរបស់ខ្ញុំស្លាប់ហើយ",
      "ខ្ញុំចង់រស់នៅភ្នំពេញ",
      "this game is killing me",
      "my phone died",
      "I want to live in Siem Reap",
      "die hard is a good film",
    ]) {
      expect(needsHelp(text), text).toBe(false);
    }
  });
});

describe("fixed sentences", () => {
  it("say it is an AI right away", () => {
    expect(GREETING.km).toContain("AI");
    expect(GREETING.km).toContain("មិនមែនមនុស្ស");
    expect(GREETING.en).toContain("not a person");
  });

  it("don't guess a gender", () => {
    for (const text of [GREETING.km, UNAVAILABLE.km, DECLINED.km, HELP.km]) {
      expect(text).not.toMatch(/បាទ|ចាស|ចា៎/);
    }
  });

  it("are recognised, so Claude doesn't see them as its own answers", () => {
    for (const text of [GREETING.km, GREETING.en, UNAVAILABLE.km, UNAVAILABLE.en, DECLINED.km, DECLINED.en]) {
      expect(isNotice(text)).toBe(true);
    }

    expect(isNotice("សួស្តី")).toBe(false);
    // Claude should know the numbers were given already.
    expect(isNotice(HELP.km)).toBe(false);
  });
});
