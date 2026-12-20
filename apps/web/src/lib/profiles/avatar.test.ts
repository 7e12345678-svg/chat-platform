import { describe, expect, it } from "vitest";

import {
  getAvatarExtension,
  getAvatarPathFromUrl,
  matchesImageSignature,
} from "./avatar";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
const HTML = new TextEncoder().encode("<html><script>");

describe("avatar helpers", () => {
  it("maps allowed MIME types to extensions", () => {
    expect(getAvatarExtension("image/png")).toBe("png");
    expect(getAvatarExtension("image/jpeg")).toBe("jpg");
    expect(getAvatarExtension("image/svg+xml")).toBeNull();
  });

  it("accepts real image bytes", () => {
    expect(matchesImageSignature(PNG, "image/png")).toBe(true);
    expect(matchesImageSignature(JPEG, "image/jpeg")).toBe(true);
    expect(matchesImageSignature(WEBP, "image/webp")).toBe(true);
  });

  it("rejects a file whose bytes do not match the claimed type", () => {
    expect(matchesImageSignature(HTML, "image/png")).toBe(false);
    expect(matchesImageSignature(JPEG, "image/png")).toBe(false);
  });

  it("extracts the storage path from our public URL only", () => {
    expect(
      getAvatarPathFromUrl(
        "https://x.supabase.co/storage/v1/object/public/avatars/u1/a.png",
      ),
    ).toBe("u1/a.png");
    expect(getAvatarPathFromUrl("https://example.com/a.png")).toBeNull();
    expect(
      getAvatarPathFromUrl(
        "https://x.supabase.co/storage/v1/object/public/avatars/../secret",
      ),
    ).toBeNull();
    expect(getAvatarPathFromUrl(null)).toBeNull();
  });
});
