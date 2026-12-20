import type { Profile } from "@/lib/profiles/profile";

/* ============================================================
 * POSTS: shared by the API and the browser (no server code).
 * ============================================================ */

export const POST_BUCKET = "posts";
export const MAX_POST_MEDIA = 10;
export const MAX_POST_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_POST_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_CAPTION_LENGTH = 2200;
export const MAX_COMMENT_LENGTH = 1000;
export const POSTS_PAGE_SIZE = 10;
export const COMMENTS_PAGE_SIZE = 50;

export type PostVisibility = "friends" | "public";
export type MediaKind = "image" | "video";

/** Upload types → [kind, file extension]. */
export const POST_MEDIA_TYPES: Record<string, [MediaKind, string]> = {
  "image/jpeg": ["image", "jpg"],
  "image/png": ["image", "png"],
  "image/webp": ["image", "webp"],
  "image/gif": ["image", "gif"],
  "video/mp4": ["video", "mp4"],
  "video/webm": ["video", "webm"],
  "video/quicktime": ["video", "mov"],
};

/** `accept` attribute for the file picker. */
export const POST_MEDIA_ACCEPT = Object.keys(POST_MEDIA_TYPES).join(",");

export const EXTENSION_KIND: Record<string, MediaKind> = Object.fromEntries(
  Object.values(POST_MEDIA_TYPES).map(([kind, extension]) => [extension, kind]),
);

/** Validation message for a file to post, or null when fine. */
export function validatePostFile(file: { type: string; size: number }): string | null {
  const entry = POST_MEDIA_TYPES[file.type];

  if (!entry) {
    return "Only photos (JPG, PNG, WebP, GIF) and videos (MP4, WebM, MOV) can be posted";
  }

  if (file.size <= 0) {
    return "This file is empty";
  }

  if (entry[0] === "image" && file.size > MAX_POST_IMAGE_BYTES) {
    return "Photos can be at most 10 MB";
  }

  if (entry[0] === "video" && file.size > MAX_POST_VIDEO_BYTES) {
    return "Videos can be at most 50 MB";
  }

  return null;
}

export interface ApiPostMedia {
  kind: MediaKind;
  url: string | null;
  width: number | null;
  height: number | null;
}

export interface ApiPost {
  id: string;
  author: Profile;
  caption: string | null;
  visibility: PostVisibility;
  media: ApiPostMedia[];
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  createdAt: string;
  editedAt: string | null;
  isMine: boolean;
}

export interface ApiComment {
  id: string;
  author: Profile;
  content: string;
  createdAt: string;
  /** I wrote it, or it's on my post. */
  canDelete: boolean;
}

