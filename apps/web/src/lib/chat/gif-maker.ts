import { GIFEncoder, applyPalette, quantize, type GifEncoder } from "gifenc";

/* ============================================================
 * MAKING GIFS IN THE BROWSER
 *
 * A real .gif plays everywhere, older iPhones included, where a
 * WebM clip recorded by Chrome would not. Frames are drawn on a
 * canvas, each gets its own 256-colour palette, and the result
 * loops forever. When it comes out bigger than the upload limit
 * it is made again smaller.
 * ============================================================ */

export const GIF_MAX_BYTES = 5 * 1024 * 1024;
/** Longest side, tried in this order until the GIF fits. */
export const GIF_WIDTHS = [480, 360, 240] as const;
export const GIF_FPS = 10;
export const MAX_CLIP_SECONDS = 5;
export const MIN_CLIP_SECONDS = 1;
export const MIN_PHOTOS = 2;
export const MAX_PHOTOS = 10;
/** Milliseconds each photo stays on screen. */
export const PHOTO_SPEEDS = { fast: 250, normal: 500, slow: 1000 } as const;
export type PhotoSpeed = keyof typeof PHOTO_SPEEDS;

export interface FrameData {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/** Draws every frame with its longest side at most `maxSide`. */
export type FrameSource = (maxSide: number) => AsyncIterable<FrameData>;

export class GifTooLargeError extends Error {
  constructor() {
    super("This GIF is too big. Choose a shorter clip or fewer photos.");
    this.name = "GifTooLargeError";
  }
}

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/** Same shape, longest side at most `maxSide`, never made bigger. */
export function fitSize(width: number, height: number, maxSide: number): { width: number; height: number } {
  if (width <= 0 || height <= 0) {
    return { width: 2, height: 2 };
  }

  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.min(even(width * scale), even(maxSide)), height: Math.min(even(height * scale), even(maxSide)) };
}

/** The moments to take frames from: `length` seconds from `start`, inside the video. */
export function clipFrameTimes(duration: number, start: number, length: number, fps = GIF_FPS): number[] {
  const step = 1 / fps;
  const from = Math.min(Math.max(0, start), Math.max(0, duration - step));
  const seconds = Math.min(Math.max(step, length), MAX_CLIP_SECONDS, Math.max(step, duration - from));
  const count = Math.max(1, Math.round(seconds * fps));

  return Array.from({ length: count }, (_, index) => from + index * step).filter(
    (time, index) => index === 0 || time < duration,
  );
}

export function isGifBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
}

function writeFrame(gif: GifEncoder, frame: FrameData, delayMs: number) {
  const palette = quantize(frame.data, 256);
  const index = applyPalette(frame.data, palette);
  gif.writeFrame(index, frame.width, frame.height, { palette, delay: delayMs });
}

/** All frames in one GIF that loops forever. */
export function encodeGif(frames: FrameData[], delayMs: number): Uint8Array {
  const gif = GIFEncoder();

  for (const frame of frames) {
    writeFrame(gif, frame, delayMs);
  }

  gif.finish();
  return gif.bytes();
}

/** Lets the page draw and respond between frames. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * The GIF, at the biggest size in `widths` that stays within
 * `maxBytes`. Frames are encoded as they are drawn, so a long
 * clip never sits in memory whole.
 */
export async function makeGif(
  source: FrameSource,
  delayMs: number,
  { maxBytes = GIF_MAX_BYTES, widths = GIF_WIDTHS }: { maxBytes?: number; widths?: readonly number[] } = {},
): Promise<Blob> {
  for (const maxSide of widths) {
    const gif = GIFEncoder();
    let frames = 0;
    let tooBig = false;

    for await (const frame of source(maxSide)) {
      writeFrame(gif, frame, delayMs);
      frames += 1;

      if (gif.bytesView().length > maxBytes) {
        tooBig = true;
        break;
      }

      await breathe();
    }

    if (frames === 0) {
      throw new Error("There is nothing to make a GIF from.");
    }

    if (tooBig) {
      continue;
    }

    gif.finish();
    const bytes = gif.bytes();

    if (bytes.length <= maxBytes) {
      return new Blob([bytes], { type: "image/gif" });
    }
  }

  throw new GifTooLargeError();
}

/* ---------------- drawing frames (browser only) ---------------- */

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });

  if (!context) {
    throw new Error("This browser can't make GIFs.");
  }

  return context;
}

function waitFor(target: HTMLVideoElement, event: string, timeoutMs = 10_000) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error("The video could not be read.")), timeoutMs);
    const onEvent = () => finish();
    const onError = () => finish(new Error("The video could not be read."));

    function finish(error?: Error) {
      clearTimeout(timer);
      target.removeEventListener(event, onEvent);
      target.removeEventListener("error", onError);
      if (error) reject(error);
      else resolve();
    }

    target.addEventListener(event, onEvent);
    target.addEventListener("error", onError);
  });
}

/** Frames of a video clip: `length` seconds from `start`, 10 a second. */
export function videoFrames(file: Blob, start: number, length: number): FrameSource {
  return async function* (maxSide: number) {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";

    try {
      const loaded = waitFor(video, "loadeddata");
      video.src = url;
      video.load();
      await loaded;

      // Safari on iPhone draws a seeked frame only once the video has played.
      await video.play().catch(() => undefined);
      video.pause();

      const { width, height } = fitSize(video.videoWidth, video.videoHeight, maxSide);
      const context = canvasOf(width, height);

      for (const time of clipFrameTimes(video.duration, start, length)) {
        if (Math.abs(video.currentTime - time) > 0.001) {
          const seeked = waitFor(video, "seeked");
          video.currentTime = time;
          await seeked;
        }

        context.drawImage(video, 0, 0, width, height);
        yield { data: context.getImageData(0, 0, width, height).data, width, height };
      }
    } finally {
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
  };
}

/** One frame per photo, all the shape of the first, the rest fitted inside. */
export function photoFrames(files: Blob[]): FrameSource {
  return async function* (maxSide: number) {
    const first = await createImageBitmap(files[0]);
    const { width, height } = fitSize(first.width, first.height, maxSide);
    first.close();
    const context = canvasOf(width, height);

    for (const file of files) {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(width / bitmap.width, height / bitmap.height);
      const drawWidth = bitmap.width * scale;
      const drawHeight = bitmap.height * scale;

      context.fillStyle = "#000";
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
      bitmap.close();

      yield { data: context.getImageData(0, 0, width, height).data, width, height };
    }
  };
}
