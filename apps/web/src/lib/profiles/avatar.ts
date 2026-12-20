/* ============================================================
 * AVATAR FILES
 * ============================================================ */

export const AVATAR_BUCKET = "avatars";

export const MAX_AVATAR_SIZE_BYTES = 2 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export function getAvatarExtension(mimeType: string): string | null {
  return EXTENSIONS[mimeType] ?? null;
}

/**
 * True when the first bytes really are the image format the
 * browser claimed. The MIME type alone is chosen by the client,
 * and avatars are served publicly, so it must not be trusted.
 */
export function matchesImageSignature(
  bytes: Uint8Array,
  mimeType: string,
): boolean {
  const startsWith = (signature: number[], offset = 0) =>
    signature.every((value, index) => bytes[offset + index] === value);

  switch (mimeType) {
    case "image/png":
      return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return startsWith([0xff, 0xd8, 0xff]);
    case "image/gif":
      return startsWith([0x47, 0x49, 0x46, 0x38]);
    case "image/webp":
      // "RIFF" .... "WEBP"
      return (
        startsWith([0x52, 0x49, 0x46, 0x46]) &&
        startsWith([0x57, 0x45, 0x42, 0x50], 8)
      );
    default:
      return false;
  }
}

/**
 * Storage path of an avatar we uploaded, from its public URL.
 * Returns null for URLs that are not in our avatars bucket.
 */
export function getAvatarPathFromUrl(url: string | null): string | null {
  if (!url) {
    return null;
  }

  const marker = `/storage/v1/object/public/${AVATAR_BUCKET}/`;
  const index = url.indexOf(marker);

  if (index === -1) {
    return null;
  }

  const path = decodeURIComponent(url.slice(index + marker.length));

  return path && !path.includes("..") ? path : null;
}
