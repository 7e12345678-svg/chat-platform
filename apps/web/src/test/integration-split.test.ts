// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { INTEGRATION_TESTS } from "../../vitest.config";

/* ============================================================
 * CI runs only the "unit" tests, so a pull request can never
 * write to the live database. That holds only while every test
 * that talks to the real Supabase project is listed in
 * INTEGRATION_TESTS (vitest.config.ts).
 * ============================================================ */

const APP = path.resolve(__dirname, "../..");

function testFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return testFiles(full);
    return /\.test\.tsx?$/.test(entry.name) ? [path.relative(APP, full).split(path.sep).join("/")] : [];
  });
}

/** A test that builds its own Supabase client with the real secret key. */
function usesRealDatabase(file: string): boolean {
  const source = readFileSync(path.join(APP, file), "utf8");
  return /createClient\(/.test(source) && /process\.env\.SUPABASE_SECRET_KEY/.test(source);
}

const isIntegration = (file: string) => INTEGRATION_TESTS.some((pattern) => path.matchesGlob(file, pattern));

describe("tests that use the real database", () => {
  const files = testFiles(path.join(APP, "src"));

  it("are all kept out of CI's unit run", () => {
    const missing = files.filter((file) => usesRealDatabase(file) && !isIntegration(file));

    expect(missing).toEqual([]);
  });

  it("are the only ones listed as integration tests", () => {
    const listed = files.filter(isIntegration);

    expect(listed.length).toBeGreaterThan(0);
    expect(listed.filter((file) => !usesRealDatabase(file))).toEqual([]);
  });
});
