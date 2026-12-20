import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { canShrink, shrinkPhoto, shrinkPhotos } from "./shrink-photo";

const KB = 1024;
const MB = 1024 * KB;

/** A photo as the browser sees it: its size, and whether it's see-through. */
let picture: { width: number; height: number; transparent?: boolean };
/** Bytes the browser needs for the redrawn photo, per type (none: not supported). */
let encoded: Record<string, number>;
let drawn: { width: number; height: number } | null;
const close = vi.fn();

function photo(type: string, bytes: number, start: number[] = []): File {
  const content = new Uint8Array(bytes);
  content.set(start);
  return new File([content], `IMG_01.${type.split("/")[1]}`, { type });
}

beforeEach(() => {
  picture = { width: 4032, height: 3024 };
  encoded = { "image/jpeg": 400 * KB, "image/webp": 300 * KB, "image/png": 3 * MB };
  drawn = null;
  close.mockClear();

  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ ...picture, close })));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return {
      drawImage: () => {
        drawn = { width: this.width, height: this.height };
      },
      getImageData: () => ({ data: new Uint8ClampedArray([1, 2, 3, 255, 1, 2, 3, picture.transparent ? 0 : 255]) }),
    } as unknown as CanvasRenderingContext2D;
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done, type = "image/png") => {
    // Browsers that can't write a type write PNG instead.
    const written = encoded[type] === undefined ? "image/png" : type;
    done(new Blob([new Uint8Array(encoded[written])], { type: written }));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("shrinkPhoto", () => {
  it("redraws a big camera photo smaller, keeping its shape", async () => {
    const small = await shrinkPhoto(photo("image/jpeg", 6 * MB));

    expect(drawn).toEqual({ width: 2048, height: 1536 });
    expect(small.size).toBe(400 * KB);
    expect(small.type).toBe("image/jpeg");
    expect(small.name).toBe("IMG_01.jpg");
    expect(close).toHaveBeenCalled();
  });

  it("takes the size asked for (profile photos)", async () => {
    await shrinkPhoto(photo("image/jpeg", 6 * MB), 512);
    expect(drawn).toEqual({ width: 512, height: 384 });
  });

  it("turns a screenshot (PNG) into a JPEG", async () => {
    const small = await shrinkPhoto(photo("image/png", 4 * MB));
    expect([small.type, small.name]).toEqual(["image/jpeg", "IMG_01.jpg"]);
  });

  it("keeps see-through parts", async () => {
    picture.transparent = true;
    const small = await shrinkPhoto(photo("image/png", 4 * MB));
    expect([small.type, small.name]).toEqual(["image/webp", "IMG_01.webp"]);

    // Safari can't write WebP: a smaller PNG is fine too.
    delete encoded["image/webp"];
    const inSafari = await shrinkPhoto(photo("image/png", 4 * MB));
    expect([inSafari.type, inSafari.name]).toEqual(["image/png", "IMG_01.png"]);
  });

  it("leaves small photos as they are", async () => {
    picture = { width: 1200, height: 900 };
    const file = photo("image/jpeg", 200 * KB);
    expect(await shrinkPhoto(file)).toBe(file);
  });

  it("keeps the original when redrawing doesn't help", async () => {
    encoded["image/jpeg"] = 950 * KB;
    const file = photo("image/jpeg", 1 * MB);
    expect(await shrinkPhoto(file)).toBe(file);
  });

  it("never touches moving pictures", async () => {
    const gif = photo("image/gif", 4 * MB);
    expect(await shrinkPhoto(gif)).toBe(gif);

    const bytes = (text: string) => [...text].map((letter) => letter.charCodeAt(0));
    const webp = photo("image/webp", 4 * MB, [...bytes("RIFF\0\0\0\0WEBPVP8X\0\0\0\0"), 0x02]);
    expect(await shrinkPhoto(webp)).toBe(webp);

    const png = photo("image/png", 4 * MB, [...bytes("\x89PNG\r\n\x1a\n"), ...bytes("\0\0\0\rIHDR"), ...new Array(17).fill(0), ...bytes("\0\0\0\x08acTL")]);
    expect(await shrinkPhoto(png)).toBe(png);
    expect(drawn).toBeNull();
  });

  it("sends the original when the browser can't read it", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => Promise.reject(new DOMException("broken", "InvalidStateError"))));
    const file = photo("image/jpeg", 6 * MB);
    expect(await shrinkPhoto(file)).toBe(file);

    vi.stubGlobal("createImageBitmap", undefined);
    expect(await shrinkPhoto(file)).toBe(file);
  });
});

describe("shrinkPhotos", () => {
  it("redraws one at a time: ten camera photos at once fill a phone's memory", async () => {
    let open = 0;
    let most = 0;
    vi.stubGlobal("createImageBitmap", async () => {
      most = Math.max(most, (open += 1));
      await new Promise((resolve) => setTimeout(resolve, 1));
      return { ...picture, close: () => (open -= 1) };
    });

    const video = new File(["film"], "clip.mp4", { type: "video/mp4" });
    const files = await shrinkPhotos([photo("image/jpeg", 6 * MB), video, photo("image/jpeg", 6 * MB)]);

    expect(files.map((file) => file.name)).toEqual(["IMG_01.jpg", "clip.mp4", "IMG_01.jpg"]);
    expect(files[1]).toBe(video);
    expect(most).toBe(1);
  });
});

describe("canShrink", () => {
  it("a big original is fine when it gets smaller before the upload", () => {
    expect(canShrink({ type: "image/jpeg", size: 12 * MB })).toBe(true);
    expect(canShrink({ type: "image/gif", size: 12 * MB })).toBe(false);
    expect(canShrink({ type: "application/pdf", size: 12 * MB })).toBe(false);
    // Too big even to open on a phone.
    expect(canShrink({ type: "image/png", size: 80 * MB })).toBe(false);

    vi.stubGlobal("createImageBitmap", undefined);
    expect(canShrink({ type: "image/jpeg", size: 12 * MB })).toBe(false);
  });
});
