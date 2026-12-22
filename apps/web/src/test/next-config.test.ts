// @vitest-environment node
import { existsSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import nextConfig from "../../next.config";

describe("next.config", () => {
  it("points Turbopack at the monorepo root, not further up", () => {
    const root = nextConfig.turbopack?.root ?? "";

    expect(path.isAbsolute(root)).toBe(true);
    expect(existsSync(path.join(root, "pnpm-lock.yaml"))).toBe(true);
    expect(existsSync(path.join(root, "pnpm-workspace.yaml"))).toBe(true);
    expect(path.join(root, "apps", "web")).toBe(path.resolve(__dirname, "../.."));
  });
});
