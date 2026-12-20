import { describe, expect, it } from "vitest";

import {
  applyFilterSteps,
  aspectRatio,
  colorTransform,
  cropRect,
  cssFilter,
  editSteps,
  NO_ADJUSTMENTS,
  outputSize,
} from "@/lib/image-edit";

const pixel = (r: number, g: number, b: number) => new Uint8ClampedArray([r, g, b, 255]);

describe("filters", () => {
  it("CSS text for the preview", () => {
    expect(cssFilter([])).toBe("none");
    expect(cssFilter(editSteps("vivid", { brightness: 10, contrast: 0, saturation: -20 }))).toBe(
      "contrast(1.1) saturate(1.35) brightness(1.1) saturate(0.8)",
    );
    expect(cssFilter([{ fn: "hue-rotate", value: 12 }])).toBe("hue-rotate(12deg)");
  });

  it("no filter leaves pixels alone", () => {
    const data = pixel(10, 200, 30);
    applyFilterSteps(data, editSteps("none", NO_ADJUSTMENTS));
    expect([...data]).toEqual([10, 200, 30, 255]);
  });

  it("matches the CSS formulas", () => {
    // grayscale(1) of pure red = its luminance.
    let data = pixel(255, 0, 0);
    applyFilterSteps(data, [{ fn: "grayscale", value: 1 }]);
    expect([...data]).toEqual([54, 54, 54, 255]);

    // contrast(2): mid-grey stays, dark gets darker.
    data = new Uint8ClampedArray([128, 64, 255, 255]);
    applyFilterSteps(data, [{ fn: "contrast", value: 2 }]);
    expect([...data]).toEqual([128, 0, 255, 255]); // 128.5 and 0.5 round to even

    // brightness then contrast, applied in order.
    const both = colorTransform([
      { fn: "brightness", value: 0.5 },
      { fn: "contrast", value: 2 },
    ]);
    expect(both.m[0]).toBeCloseTo(1);
    expect(both.offset[0]).toBeCloseTo(-0.5);
  });

  it("keeps alpha", () => {
    const data = new Uint8ClampedArray([100, 100, 100, 7]);
    applyFilterSteps(data, editSteps("noir", NO_ADJUSTMENTS));
    expect(data[3]).toBe(7);
  });
});

describe("crop", () => {
  it("largest frame of the aspect, centred", () => {
    expect(cropRect(4000, 3000, 1, { zoom: 1, cx: 2000, cy: 1500 })).toEqual({ x: 500, y: 0, width: 3000, height: 3000 });
    expect(cropRect(3000, 4000, 16 / 9, { zoom: 1, cx: 1500, cy: 2000 })).toMatchObject({ x: 0, width: 3000 });
  });

  it("zoom shrinks it; the center stays inside the photo", () => {
    const rect = cropRect(4000, 3000, 1, { zoom: 2, cx: 0, cy: 99999 });
    expect(rect).toEqual({ x: 0, y: 1500, width: 1500, height: 1500 });
    expect(cropRect(100, 100, 1, { zoom: 99, cx: 50, cy: 50 }).width).toBe(25);
  });

  it("aspect choices and output size", () => {
    expect(aspectRatio("original", 1200, 800)).toBe(1.5);
    expect(aspectRatio("4:5", 1, 1)).toBe(0.8);
    expect(outputSize({ x: 0, y: 0, width: 4096, height: 2048 })).toEqual({ width: 2048, height: 1024 });
    expect(outputSize({ x: 0, y: 0, width: 800, height: 600 })).toEqual({ width: 800, height: 600 });
  });
});
