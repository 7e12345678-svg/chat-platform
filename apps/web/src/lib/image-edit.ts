/* ============================================================
 * PHOTO EDITING: pure helpers (no DOM)
 *
 * Filters are lists of CSS filter steps. The editor previews them
 * with the CSS `filter` property, and bakes them into the saved
 * photo with the same color math (Filter Effects spec), so what
 * you see is what gets posted, in every browser.
 * ============================================================ */

export type FilterStep =
  | { fn: "brightness"; value: number }
  | { fn: "contrast"; value: number }
  | { fn: "saturate"; value: number }
  | { fn: "sepia"; value: number }
  | { fn: "grayscale"; value: number }
  | { fn: "hue-rotate"; value: number };

export interface FilterPreset {
  id: string;
  label: string;
  steps: FilterStep[];
}

export const FILTER_PRESETS: FilterPreset[] = [
  { id: "none", label: "Original", steps: [] },
  {
    id: "vivid",
    label: "Vivid",
    steps: [
      { fn: "contrast", value: 1.1 },
      { fn: "saturate", value: 1.35 },
    ],
  },
  {
    id: "warm",
    label: "Warm",
    steps: [
      { fn: "sepia", value: 0.25 },
      { fn: "saturate", value: 1.2 },
      { fn: "brightness", value: 1.03 },
    ],
  },
  {
    id: "cool",
    label: "Cool",
    steps: [
      { fn: "saturate", value: 0.9 },
      { fn: "hue-rotate", value: 12 },
      { fn: "brightness", value: 1.05 },
    ],
  },
  {
    id: "fade",
    label: "Fade",
    steps: [
      { fn: "contrast", value: 0.8 },
      { fn: "brightness", value: 1.1 },
      { fn: "saturate", value: 0.8 },
    ],
  },
  {
    id: "vintage",
    label: "Vintage",
    steps: [
      { fn: "sepia", value: 0.45 },
      { fn: "contrast", value: 0.9 },
      { fn: "brightness", value: 1.05 },
      { fn: "saturate", value: 0.9 },
    ],
  },
  {
    id: "mono",
    label: "Mono",
    steps: [
      { fn: "grayscale", value: 1 },
      { fn: "contrast", value: 1.1 },
    ],
  },
  {
    id: "noir",
    label: "Noir",
    steps: [
      { fn: "grayscale", value: 1 },
      { fn: "contrast", value: 1.45 },
      { fn: "brightness", value: 0.9 },
    ],
  },
];

/** Sliders, each -50…50 (0 = unchanged). */
export interface Adjustments {
  brightness: number;
  contrast: number;
  saturation: number;
}

export const NO_ADJUSTMENTS: Adjustments = { brightness: 0, contrast: 0, saturation: 0 };

/** A preset followed by the slider adjustments. */
export function editSteps(presetId: string, adjust: Adjustments): FilterStep[] {
  const preset = FILTER_PRESETS.find((item) => item.id === presetId) ?? FILTER_PRESETS[0];
  const steps = [...preset.steps];

  if (adjust.brightness) steps.push({ fn: "brightness", value: 1 + adjust.brightness / 100 });
  if (adjust.contrast) steps.push({ fn: "contrast", value: 1 + adjust.contrast / 100 });
  if (adjust.saturation) steps.push({ fn: "saturate", value: 1 + adjust.saturation / 100 });

  return steps;
}

/** CSS `filter` value for the preview ("none" when nothing). */
export function cssFilter(steps: FilterStep[]): string {
  if (steps.length === 0) return "none";
  return steps.map((step) => `${step.fn}(${step.fn === "hue-rotate" ? `${step.value}deg` : step.value})`).join(" ");
}

/* ---------------- color math ---------------- */

/** rgb' = m · rgb + offset (channels 0…1). */
export interface ColorTransform {
  m: number[]; // 3×3, row-major
  offset: number[]; // 3
}

const IDENTITY: ColorTransform = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], offset: [0, 0, 0] };

function stepTransform(step: FilterStep): ColorTransform {
  const v = step.value;

  switch (step.fn) {
    case "brightness":
      return { m: [v, 0, 0, 0, v, 0, 0, 0, v], offset: [0, 0, 0] };
    case "contrast": {
      const o = 0.5 - 0.5 * v;
      return { m: [v, 0, 0, 0, v, 0, 0, 0, v], offset: [o, o, o] };
    }
    case "saturate":
      return {
        m: [
          0.213 + 0.787 * v, 0.715 - 0.715 * v, 0.072 - 0.072 * v,
          0.213 - 0.213 * v, 0.715 + 0.285 * v, 0.072 - 0.072 * v,
          0.213 - 0.213 * v, 0.715 - 0.715 * v, 0.072 + 0.928 * v,
        ],
        offset: [0, 0, 0],
      };
    case "sepia": {
      const s = 1 - Math.min(1, v);
      return {
        m: [
          0.393 + 0.607 * s, 0.769 - 0.769 * s, 0.189 - 0.189 * s,
          0.349 - 0.349 * s, 0.686 + 0.314 * s, 0.168 - 0.168 * s,
          0.272 - 0.272 * s, 0.534 - 0.534 * s, 0.131 + 0.869 * s,
        ],
        offset: [0, 0, 0],
      };
    }
    case "grayscale": {
      const s = 1 - Math.min(1, v);
      return {
        m: [
          0.2126 + 0.7874 * s, 0.7152 - 0.7152 * s, 0.0722 - 0.0722 * s,
          0.2126 - 0.2126 * s, 0.7152 + 0.2848 * s, 0.0722 - 0.0722 * s,
          0.2126 - 0.2126 * s, 0.7152 - 0.7152 * s, 0.0722 + 0.9278 * s,
        ],
        offset: [0, 0, 0],
      };
    }
    case "hue-rotate": {
      const a = (v * Math.PI) / 180;
      const c = Math.cos(a);
      const n = Math.sin(a);
      return {
        m: [
          0.213 + c * 0.787 - n * 0.213, 0.715 - c * 0.715 - n * 0.715, 0.072 - c * 0.072 + n * 0.928,
          0.213 - c * 0.213 + n * 0.143, 0.715 + c * 0.285 + n * 0.14, 0.072 - c * 0.072 - n * 0.283,
          0.213 - c * 0.213 - n * 0.787, 0.715 - c * 0.715 + n * 0.715, 0.072 + c * 0.928 + n * 0.072,
        ],
        offset: [0, 0, 0],
      };
    }
  }
}

/** `second` after `first`. */
function compose(first: ColorTransform, second: ColorTransform): ColorTransform {
  const m: number[] = [];
  const offset: number[] = [];

  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      let sum = 0;
      for (let k = 0; k < 3; k += 1) sum += second.m[row * 3 + k] * first.m[k * 3 + col];
      m.push(sum);
    }

    let shifted = second.offset[row];
    for (let k = 0; k < 3; k += 1) shifted += second.m[row * 3 + k] * first.offset[k];
    offset.push(shifted);
  }

  return { m, offset };
}

/** All steps as one transform (applied left to right, like CSS). */
export function colorTransform(steps: FilterStep[]): ColorTransform {
  return steps.reduce((total, step) => compose(total, stepTransform(step)), IDENTITY);
}

/** Apply steps to RGBA pixels in place (alpha untouched). */
export function applyFilterSteps(pixels: Uint8ClampedArray, steps: FilterStep[]): void {
  if (steps.length === 0) return;

  const { m, offset } = colorTransform(steps);
  const o = offset.map((value) => value * 255);

  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];

    // Uint8ClampedArray rounds and clamps to 0…255.
    pixels[i] = m[0] * r + m[1] * g + m[2] * b + o[0];
    pixels[i + 1] = m[3] * r + m[4] * g + m[5] * b + o[1];
    pixels[i + 2] = m[6] * r + m[7] * g + m[8] * b + o[2];
  }
}

/* ---------------- crop ---------------- */

export type AspectChoice = "original" | "1:1" | "4:5" | "16:9";

export const ASPECT_CHOICES: AspectChoice[] = ["original", "1:1", "4:5", "16:9"];

/** Width / height of the crop frame. */
export function aspectRatio(choice: AspectChoice, width: number, height: number): number {
  switch (choice) {
    case "1:1":
      return 1;
    case "4:5":
      return 4 / 5;
    case "16:9":
      return 16 / 9;
    default:
      return width / height;
  }
}

/** Zoom (1 = largest frame that fits) and center, in source pixels. */
export interface CropState {
  zoom: number;
  cx: number;
  cy: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MAX_ZOOM = 4;

/** The part of a width×height image inside the crop frame. */
export function cropRect(width: number, height: number, ratio: number, crop: CropState): Rect {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, crop.zoom));
  const [baseWidth, baseHeight] = width / height > ratio ? [height * ratio, height] : [width, width / ratio];
  const cropWidth = baseWidth / zoom;
  const cropHeight = baseHeight / zoom;
  const cx = Math.min(width - cropWidth / 2, Math.max(cropWidth / 2, crop.cx));
  const cy = Math.min(height - cropHeight / 2, Math.max(cropHeight / 2, crop.cy));

  return { x: cx - cropWidth / 2, y: cy - cropHeight / 2, width: cropWidth, height: cropHeight };
}

/** Output size: the crop, at most `maxSide` on its long side. */
export function outputSize(rect: Rect, maxSide = 2048): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(rect.width, rect.height));
  return { width: Math.max(1, Math.round(rect.width * scale)), height: Math.max(1, Math.round(rect.height * scale)) };
}

/* ---------------- text ---------------- */

export type TextSize = "small" | "medium" | "large";
export type TextPlace = "top" | "middle" | "bottom";

export interface TextOverlay {
  text: string;
  color: string;
  size: TextSize;
  place: TextPlace;
  /** Dark box behind the text. */
  background: boolean;
}

export const TEXT_COLORS = ["#ffffff", "#111111", "#facc15", "#ef4444", "#3b82f6", "#22c55e"];

/** Font size as a share of the photo's width. */
export const TEXT_SIZE_RATIO: Record<TextSize, number> = { small: 0.045, medium: 0.065, large: 0.09 };

/** Vertical center of the text, as a share of the height. */
export const TEXT_PLACE_RATIO: Record<TextPlace, number> = { top: 0.15, middle: 0.5, bottom: 0.85 };
