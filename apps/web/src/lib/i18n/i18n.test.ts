// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { setLocaleForTests, t, tn } from "./index";
import { km } from "./km";

afterEach(() => setLocaleForTests("en"));

describe("t / tn", () => {
  it("shows English by default and fills placeholders", () => {
    expect(t("Archive")).toBe("Archive");
    expect(t("Replying to {name}", { name: "Dara" })).toBe("Replying to Dara");
    expect(tn(1, "{n} vote", "{n} votes")).toBe("1 vote");
    expect(tn(3, "{n} vote", "{n} votes")).toBe("3 votes");
  });

  it("uses Khmer when chosen, falling back to English for unknown text", () => {
    setLocaleForTests("km");

    expect(t("Archive")).toBe("ទុកក្នុងបណ្ណសារ");
    expect(t("Replying to {name}", { name: "Dara" })).toBe("កំពុងឆ្លើយតបទៅកាន់ Dara");
    expect(t("Some server text")).toBe("Some server text");
    expect(tn(2, "{n} member", "{n} members")).toBe("សមាជិក 2 នាក់");
  });

  it("keeps every {placeholder} in the Khmer text", () => {
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join(",");

    for (const [english, khmer] of Object.entries(km)) {
      expect(placeholders(khmer), english).toBe(placeholders(english));
    }
  });
});

/* Every literal t("…") / tn(…) in the app has a Khmer entry. */
describe("Khmer dictionary coverage", () => {
  const root = path.resolve(__dirname, "../..");

  const sourceFiles = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return name === "test" ? [] : sourceFiles(full);
      return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [full] : [];
    });

  it("translates every UI string", () => {
    const missing = new Set<string>();
    const unescape = (value: string) => value.replace(/\\(.)/g, "$1");

    for (const file of sourceFiles(root)) {
      const source = readFileSync(file, "utf8");

      for (const match of source.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) {
        const key = unescape(match[1]);
        if (/[A-Za-z]/.test(key) && !(key in km)) missing.add(`${key}  (${path.relative(root, file)})`);
      }

      for (const match of source.matchAll(/\btn\(\s*[^,]+,\s*"((?:[^"\\]|\\.)*)",\s*"((?:[^"\\]|\\.)*)"/g)) {
        for (const key of [unescape(match[1]), unescape(match[2])]) {
          if (!(key in km)) missing.add(`${key}  (${path.relative(root, file)})`);
        }
      }
    }

    expect([...missing]).toEqual([]);
  });

  it("translates what the server answers about the AI", () => {
    const files = ["app/api/companion/route.ts", "lib/companion/rules.ts", "app/api/friends/requests/route.ts", "app/api/conversations/route.ts", "lib/profiles/profile-schemas.ts"];
    const messages = files.flatMap((file) =>
      // Texts for the log end with a colon.
      [...readFileSync(path.join(root, file), "utf8").matchAll(/"([^"\n]*(?:\bAI\b|\btoday\b)[^"\n]*[^":\n])"/g)].map((match) => match[1]),
    );

    expect(messages.length).toBeGreaterThanOrEqual(8);
    expect(messages.filter((message) => !(message in km))).toEqual([]);
  });
});
