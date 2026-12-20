/* ============================================================
 * SMALLER PHOTOS
 *
 * A phone camera makes photos of 3 to 12 MB, shown here a few
 * hundred pixels wide. The browser redraws them before the
 * upload, so sending is quick and everyone who opens the chat
 * or the feed downloads a tenth of it. Redrawing also drops what
 * the camera wrote into the file, such as where it was taken.
 *
 * The original is sent as it is when it's small already, moves
 * (GIF, moving WebP / PNG), or can't be read.
 * ============================================================ */

/** Sharp on any phone or laptop screen, and when zoomed in. */
const MAX_SIDE = 2048;
const QUALITY = 0.82;
/** Below this there's nothing worth gaining. */
const SMALL_BYTES = 400 * 1024;
/** Larger than any phone makes: opening it could crash the tab. */
const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024;

const EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** May this one be over the upload limit? It gets smaller first. */
export function canShrink(file: { type: string; size: number }): boolean {
  return Boolean(EXTENSION[file.type]) && file.size <= MAX_ORIGINAL_BYTES && typeof createImageBitmap === "function";
}

/** One at a time: ten camera photos at once fill a phone's memory. */
export async function shrinkPhotos(files: File[]): Promise<File[]> {
  const smaller: File[] = [];

  for (const file of files) {
    smaller.push(await shrinkPhoto(file));
  }

  return smaller;
}

export async function shrinkPhoto(file: File, maxSide = MAX_SIDE): Promise<File> {
  if (!canShrink(file)) {
    return file;
  }

  try {
    return (await isMoving(file)) ? file : await redraw(file, maxSide);
  } catch (error) {
    console.warn("Couldn't make the photo smaller, sending it as it is:", error);
    return file;
  }
}

async function redraw(file: File, maxSide: number): Promise<File> {
  // Turned the right way up, as the camera meant it.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));

  if (scale === 1 && file.size <= SMALL_BYTES) {
    bitmap.close();
    return file;
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));

  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  // JPEG can't be see-through. Safari writes PNG when asked for WebP.
  const type = file.type !== "image/jpeg" && isSeeThrough(context, canvas) ? "image/webp" : "image/jpeg";
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, QUALITY));

  // Phones are slow to give this memory back by themselves.
  canvas.width = 0;

  if (!blob || blob.size > file.size * 0.9) {
    return file;
  }

  const name = `${file.name.replace(/\.[^.]+$/, "") || "photo"}.${EXTENSION[blob.type] ?? "jpg"}`;
  return new File([blob], name, { type: blob.type, lastModified: file.lastModified });
}

function isSeeThrough(context: CanvasRenderingContext2D, { width, height }: HTMLCanvasElement): boolean {
  const pixels = context.getImageData(0, 0, width, height).data;

  for (let alpha = 3; alpha < pixels.length; alpha += 4) {
    if (pixels[alpha] < 255) return true;
  }

  return false;
}

/** A redrawn moving picture would be stuck on its first frame. */
async function isMoving(file: File): Promise<boolean> {
  const bytes = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const text = String.fromCharCode(...bytes);

  return file.type === "image/webp"
    ? text.startsWith("VP8X", 12) && (bytes[20] & 2) !== 0
    : file.type === "image/png" && text.includes("acTL");
}
