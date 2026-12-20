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
/** Reels: one vertical-friendly video, at most this long. */
export const MAX_REEL_SECONDS = 90;
export const MAX_BIO_LENGTH = 160;

/** Post reactions (keep in sync with post_likes_reaction_check). */
export const POST_REACTIONS = ["❤️", "😂", "😮", "😢", "😡", "👍"] as const;
export type PostReaction = (typeof POST_REACTIONS)[number];

export function isPostReaction(value: unknown): value is PostReaction {
  return (POST_REACTIONS as readonly unknown[]).includes(value);
}

/** Lower-case #hashtags in a text (unique, at most 20). */
const HASHTAG_PATTERN = /(^|[^\p{L}\p{M}\p{N}_&#])#([\p{L}\p{M}\p{N}_]{1,50})/gu;

export function extractHashtags(text: string): string[] {
  const tags = new Set<string>();

  for (const match of text.matchAll(HASHTAG_PATTERN)) {
    // Not only digits ("#1" is a number, not a tag).
    if (!/^\d+$/.test(match[2])) {
      tags.add(match[2].toLowerCase());
    }

    if (tags.size >= 20) break;
  }

  return [...tags];
}

export type CaptionPart = { text: string; hashtag?: string; username?: string };

/** Split a caption into plain text, #hashtags and @mentions. */
export function splitCaption(text: string): CaptionPart[] {
  const pattern = /(^|[^\p{L}\p{M}\p{N}_&#@.])(?:#([\p{L}\p{M}\p{N}_]{1,50})|@([a-z0-9_]{3,20})(?![a-z0-9_]))/giu;
  const parts: CaptionPart[] = [];
  let last = 0;

  for (const match of text.matchAll(pattern)) {
    const start = (match.index ?? 0) + match[1].length;
    const token = match[2] !== undefined ? `#${match[2]}` : `@${match[3]}`;

    if (match[2] !== undefined && /^\d+$/.test(match[2])) continue;

    if (start > last) parts.push({ text: text.slice(last, start) });

    parts.push(
      match[2] !== undefined
        ? { text: token, hashtag: match[2].toLowerCase() }
        : { text: token, username: match[3].toLowerCase() },
    );
    last = start + token.length;
  }

  if (last < text.length) parts.push({ text: text.slice(last) });

  return parts;
}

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
  /** Videos: a still frame shown before playing. */
  posterUrl?: string | null;
  /** Videos: length in seconds. */
  duration?: number | null;
}

export interface ApiPost {
  id: string;
  author: Profile;
  caption: string | null;
  visibility: PostVisibility;
  media: ApiPostMedia[];
  /** All reactions together. */
  likeCount: number;
  commentCount: number;
  /** I reacted (any reaction). */
  likedByMe: boolean;
  myReaction: PostReaction | null;
  /** Most used reactions first. */
  reactions: { emoji: PostReaction; count: number }[];
  isReel: boolean;
  /** Only the author sees drafts. */
  isDraft: boolean;
  /** When a scheduled post will be shared (author only); null once shared. */
  scheduledFor: string | null;
  viewCount: number;
  saved: boolean;
  hashtags: string[];
  createdAt: string;
  editedAt: string | null;
  isMine: boolean;
}

export interface ApiComment {
  id: string;
  author: Profile;
  content: string;
  /** Set on replies (one level). */
  parentId: string | null;
  createdAt: string;
  /** I wrote it, or it's on my post. */
  canDelete: boolean;
}


/* ---------------- profiles + activity ---------------- */

export interface SocialProfile extends Profile {
  bio: string | null;
  coverUrl: string | null;
  /** Posts I can see. */
  postCount: number;
  friendCount: number;
  followerCount: number;
  followingCount: number;
  /** I follow them. */
  isFollowing: boolean;
  /** They follow me. */
  followsMe: boolean;
  isMe: boolean;
}

export type ActivityKind = "post_reaction" | "post_comment" | "comment_reply" | "mention" | "follow";

export interface ApiActivity {
  id: string;
  kind: ActivityKind;
  actor: Profile;
  postId: string | null;
  commentId: string | null;
  reaction: string | null;
  /** First photo / video poster of the post, if any. */
  thumbnailUrl: string | null;
  /** Comment text or caption, shortened. */
  preview: string | null;
  createdAt: string;
  read: boolean;
}

/* ---------------- search ---------------- */

export const MAX_POST_SEARCH_LENGTH = 100;

/** A person in search results or suggestions. */
export interface FeedPerson extends Profile {
  isFollowing: boolean;
  followsMe: boolean;
  /** Friends we have in common (suggestions). */
  mutualCount: number;
}

export interface HashtagResult {
  tag: string;
  postCount: number;
}

export interface FeedSearchResult {
  people: FeedPerson[];
  tags: HashtagResult[];
}

/* ---------------- links to posts ---------------- */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Link that opens a post in this app: https://host/?post=<id>. */
export function postLink(origin: string, postId: string): string {
  return `${origin}/?post=${postId}`;
}

/** The post id of a link made by postLink() on this site, or null. */
export function postIdFromLink(url: string, origin: string): string | null {
  try {
    const parsed = new URL(url, origin);
    const id = parsed.searchParams.get("post");

    if (parsed.origin !== origin || parsed.pathname !== "/" || !id || !UUID_PATTERN.test(id)) {
      return null;
    }

    return id.toLowerCase();
  } catch {
    return null;
  }
}
