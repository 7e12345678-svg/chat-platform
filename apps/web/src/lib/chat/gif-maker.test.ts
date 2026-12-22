import { describe, expect, it } from "vitest";

import {
  GIF_WIDTHS,
  GifTooLargeError,
  clipFrameTimes,
  encodeGif,
  fitSize,
  isGifBytes,
  makeGif,
  type FrameData,
} from "./gif-maker";

/** A frame filled with one colour plus noise, so frames don't compress to nothing. */
function frame(width: number, height: number, seed = 1, noisy = false): FrameData {
  const data = new Uint8ClampedArray(width * height * 4);
  let value = seed;

  for (let index = 0; index < data.length; index += 4) {
    value = (value * 1103515245 + 12345) & 0x7fffffff;
    data[index] = noisy ? value & 255 : 200;
    data[index + 1] = noisy ? (value >> 8) & 255 : 40 * seed;
    data[index + 2] = noisy ? (value >> 16) & 255 : 90;
    data[index + 3] = 255;
  }

  return { data, width, height };
}

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

describe("fitSize", () => {
  it("fits the longest side and keeps the shape", () => {
    expect(fitSize(1920, 1080, 480)).toEqual({ width: 480, height: 270 });
    expect(fitSize(1080, 1920, 480)).toEqual({ width: 270, height: 480 });
  });

  it("never makes a small picture bigger", () => {
    expect(fitSize(200, 100, 480)).toEqual({ width: 200, height: 100 });
  });

  it("gives even sizes of at least 2", () => {
    expect(fitSize(1001, 3, 480)).toEqual({ width: 480, height: 2 });
    expect(fitSize(0, 0, 480)).toEqual({ width: 2, height: 2 });
  });
});

describe("clipFrameTimes", () => {
  it("takes 10 frames a second from the start point", () => {
    const times = clipFrameTimes(10, 2, 1);

    expect(times).toHaveLength(10);
    expect(times[0]).toBeCloseTo(2);
    expect(times[9]).toBeCloseTo(2.9);
  });

  it("stops at the end of the video", () => {
    const times = clipFrameTimes(3, 2.5, 5);

    expect(times).toHaveLength(5);
    expect(Math.max(...times)).toBeLessThan(3);
  });

  it("keeps the clip at most 5 seconds and the start inside the video", () => {
    expect(clipFrameTimes(60, 0, 30)).toHaveLength(50);
    expect(clipFrameTimes(4, -3, 1)[0]).toBe(0);
    expect(clipFrameTimes(4, 99, 1).length).toBeGreaterThan(0);
  });
});

describe("encodeGif", () => {
  it("writes a looping GIF", () => {
    const bytes = encodeGif([frame(8, 6, 1), frame(8, 6, 2)], 500);

    expect(new TextDecoder().decode(bytes.slice(0, 6))).toBe("GIF89a");
    expect(isGifBytes(bytes)).toBe(true);
    // NETSCAPE2.0 block: loops
    expect(new TextDecoder().decode(bytes)).toContain("NETSCAPE2.0");
    expect(bytes[bytes.length - 1]).toBe(0x3b);
  });
});

describe("isGifBytes", () => {
  it("knows a GIF from other files", () => {
    expect(isGifBytes(new TextEncoder().encode("GIF87a...."))).toBe(true);
    expect(isGifBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(false);
    expect(isGifBytes(new Uint8Array([]))).toBe(false);
  });
});

describe("makeGif", () => {
  it("makes the GIF at the first size that fits", async () => {
    const asked: number[] = [];
    const blob = await makeGif(async function* (maxSide) {
      asked.push(maxSide);
      yield frame(8, 6, 1);
      yield frame(8, 6, 2);
    }, 250);

    expect(asked).toEqual([GIF_WIDTHS[0]]);
    expect(blob.type).toBe("image/gif");
    expect(isGifBytes(await bytesOf(blob))).toBe(true);
  });

  it("tries a smaller size when the GIF is too big", async () => {
    const asked: number[] = [];
    const blob = await makeGif(
      async function* (maxSide) {
        asked.push(maxSide);
        const side = maxSide === GIF_WIDTHS[0] ? 64 : 4;
        yield frame(side, side, 1, true);
        yield frame(side, side, 2, true);
      },
      250,
      { maxBytes: 2000 },
    );

    expect(asked).toEqual([GIF_WIDTHS[0], GIF_WIDTHS[1]]);
    expect(blob.size).toBeLessThanOrEqual(2000);
  });

  it("says so when even the smallest size is too big", async () => {
    await expect(
      makeGif(
        async function* () {
          yield frame(64, 64, 1, true);
        },
        250,
        { maxBytes: 100 },
      ),
    ).rejects.toBeInstanceOf(GifTooLargeError);
  });

  it("needs at least one frame", async () => {
    await expect(makeGif(async function* () {}, 250)).rejects.toThrow();
  });
});
