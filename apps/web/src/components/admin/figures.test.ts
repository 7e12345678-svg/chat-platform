import { afterEach, describe, expect, it, vi } from "vitest";

import { setLocaleForTests } from "@/lib/i18n";

import { formatBytes, formatDay } from "./figures";

afterEach(() => {
  setLocaleForTests("en");
  vi.restoreAllMocks();
});

describe("formatBytes", () => {
  it("keeps a size and its unit on one line", () => {
    const MB = 1024 ** 2;
    expect(formatBytes(5.2 * MB)).toBe("5.2\u00a0MB");
    expect(formatBytes(500 * MB)).toBe("500\u00a0MB");
    expect(formatBytes(1024 * MB)).toBe("1\u00a0GB");
  });
});

describe("formatDay", () => {
  it("names a day in English", () => {
    expect(formatDay("2026-12-09")).toBe("Dec 9");
    expect(formatDay("2026-12-09", true)).toBe("Wed, Dec 9");
  });

  it("names a day in Khmer, also where the browser has no Khmer dates", () => {
    // Chrome: asked for km-KH, it answers in the language it runs in.
    const inBrowserLanguage = Date.prototype.toLocaleDateString;
    vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (this: Date, _locale, options) {
      return inBrowserLanguage.call(this, "en-US", options);
    });
    setLocaleForTests("km");

    expect(formatDay("2026-12-09")).toBe("9 ធ្នូ");
    expect(formatDay("2026-12-09", true)).toBe("ពុធ 9 ធ្នូ");
    expect(formatDay("2027-01-03", true)).toBe("អាទិត្យ 3 មករា");
  });
});
