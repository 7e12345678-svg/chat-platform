import { describe, expect, it } from "vitest";

import { attempt } from "./attempt";

describe("attempt", () => {
  it("resolves with the result, or with the recovery value", async () => {
    expect(await attempt(async () => 5, () => 0)).toBe(5);
    expect(
      await attempt(
        async () => {
          throw new Error("boom");
        },
        (error) => (error instanceof Error ? error.message : "?"),
      ),
    ).toBe("boom");
  });
});
