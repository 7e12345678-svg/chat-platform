import { describe, expect, it } from "vitest";

import { axisTicks, fillLevel } from "./dashboard";

describe("axisTicks", () => {
  it("goes from 0 past the highest value in round steps", () => {
    expect(axisTicks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(axisTicks(34)).toEqual([0, 10, 20, 30, 40]);
    expect(axisTicks(100)).toEqual([0, 50, 100]);
    expect(axisTicks(12_345)).toEqual([0, 5000, 10_000, 15_000]);
  });

  it("counts whole things: never half a message", () => {
    expect(axisTicks(0)).toEqual([0, 1]);
    expect(axisTicks(1)).toEqual([0, 1]);
    expect(axisTicks(3)).toEqual([0, 1, 2, 3]);
  });

  it("stays readable at any size", () => {
    for (let max = 0; max < 5000; max += 7) {
      const ticks = axisTicks(max);
      expect(ticks.length).toBeLessThanOrEqual(5);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
    }
  });
});

describe("fillLevel", () => {
  it("warns before it is full, not when it is too late", () => {
    expect(fillLevel(0, 100)).toBe("fine");
    expect(fillLevel(74, 100)).toBe("fine");
    expect(fillLevel(75, 100)).toBe("filling");
    expect(fillLevel(90, 100)).toBe("full");
    expect(fillLevel(140, 100)).toBe("full");
  });
});
