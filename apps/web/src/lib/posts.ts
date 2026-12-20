import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { getBlockedUserIds } from "@/lib/chat/blocks";
import {
  EXTENSION_KIND,
  MAX_CAPTION_LENGTH,
  MAX_COMMENT_LENGTH,
  MAX_POST_MEDIA,
  POST_BUCKET,
  POSTS_PAGE_SIZE,
  type ApiComment,
  type ApiPost,
  type MediaKind,
  type PostVisibility,
} from "@/lib/posts-shared";
import { isUuid, mapProfileRow, PROFILE_SELECT, type Profile, type ProfileRow } from "@/lib/profiles/profile";
import { getFriendIds } from "@/lib/stories";

/* ============================================================
 * POSTS FEED
 *
 * Posts with a caption and up to 10 photos/videos. "friends"
 * posts are seen by the author's friends, "public" posts by
 * anyone signed in; never across a block. Files live in the
 * private "posts" bucket: the browser uploads them straight to
 * storage with signed upload URLs (videos are too big to pass
 * through the API), then the API checks each file before the
 * post is saved. Files are served with short-lived signed URLs.
 *
 * Keep in sync with
 * supabase/migrations/20261226000000_posts_feed.sql
 * ============================================================ */

export * from "@/lib/posts-shared";

const SIGNED_URL_SECONDS = 60 * 60;

/* ---------------- input ---------------- */

export const UploadRequestSchema = z.object({
  files: z
    .array(z.object({ type: z.string().max(100), size: z.number().int() }))
    .min(1, "Choose at least one photo or video")
    .max(MAX_POST_MEDIA, `At most ${MAX_POST_MEDIA} photos or videos`),
});

const dimension = z.number().int().min(1).max(20000).optional();

export const CreatePostSchema = z
  .object({
    caption: z
      .string()
      .transform((value) => value.trim())
      .pipe(z.string().max(MAX_CAPTION_LENGTH, "The caption is too long"))
      .optional()
      .default(""),
    visibility: z.enum(["friends", "public"]).optional().default("friends"),
    media: z
      .array(z.object({ path: z.string().max(200), width: dimension, height: dimension }))
      .max(MAX_POST_MEDIA, `At most ${MAX_POST_MEDIA} photos or videos`)
      .optional()
      .default([]),
  })
  .refine((value) => value.caption.length > 0 || value.media.length > 0, "Write something or add a photo or video");

export const UpdatePostSchema = z
  .object({
    caption: z
      .string()
      .transform((value) => value.trim())
      .pipe(z.string().max(MAX_CAPTION_LENGTH, "The caption is too long"))
      .optional(),
    visibility: z.enum(["friends", "public"]).optional(),
  })
  .strict()
  .refine((value) => value.caption !== undefined || value.visibility !== undefined, "Nothing to change");

export const CommentInputSchema = z.object({
  content: z
    .string()
    .transform((value) => value.trim())
    .pipe(
      z
        .string()
        .min(1, "Write a comment")
        .max(MAX_COMMENT_LENGTH, "The comment is too long"),
    ),
});

/** Kind of a path I uploaded (`<userId>/<uuid>.<ext>`), or null. */
export function mediaKindForPath(path: string, userId: string): MediaKind | null {
  const match = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\.([a-z0-9]{3,4})$/.exec(path);

  if (!match || match[1] !== userId || !isUuid(match[2])) {
    return null;
  }

  return EXTENSION_KIND[match[3]] ?? null;
}

/** Real media kind from the first bytes of a file. */
export function sniffMediaKind(bytes: Uint8Array): MediaKind | null {
  const starts = (offset: number, ...values: number[]) =>
    values.every((value, index) => bytes[offset + index] === value);

  if (
    starts(0, 0xff, 0xd8, 0xff) ||
    starts(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) ||
    starts(0, 0x47, 0x49, 0x46, 0x38) ||
    (starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50))
  ) {
    return "image";
  }

  // MP4 / MOV: "ftyp" box at byte 4. WebM: EBML header.
  if (starts(4, 0x66, 0x74, 0x79, 0x70) || starts(0, 0x1a, 0x45, 0xdf, 0xa3)) {
    return "video";
  }

  return null;
}

/* ---------------- rows ---------------- */

export interface PostMedia {
  path: string;
  kind: MediaKind;
  width?: number;
  height?: number;
}

export interface PostRow {
  id: string;
  user_id: string;
  caption: string | null;
  media: PostMedia[] | null;
  visibility: PostVisibility;
  like_count: number;
  comment_count: number;
  created_at: string;
  edited_at: string | null;
}

export const POST_SELECT =
  "id, user_id, caption, media, visibility, like_count, comment_count, created_at, edited_at";

/* ---------------- access ---------------- */

/** May `viewerId` see this post? */
export async function canViewPost(
  supabase: SupabaseClient,
  viewerId: string,
  post: Pick<PostRow, "user_id" | "visibility">,
): Promise<boolean> {
  if (post.user_id === viewerId) {
    return true;
  }

  const blocked = await getBlockedUserIds(supabase, viewerId);

  if (blocked.has(post.user_id)) {
    return false;
  }

  if (post.visibility === "public") {
    return true;
  }

  return (await getFriendIds(supabase, viewerId)).includes(post.user_id);
}

/** The post, if it exists and the viewer may see it. */
export async function loadVisiblePost(
  supabase: SupabaseClient,
  viewerId: string,
  postId: string,
): Promise<{ ok: true; post: PostRow } | { ok: false; status: 404 | 500; message: string }> {
  if (!isUuid(postId)) {
    return { ok: false, status: 404, message: "Post not found" };
  }

  const { data, error } = await supabase.from("posts").select(POST_SELECT).eq("id", postId).maybeSingle();

  if (error) {
    console.error("Failed to load post:", error);
    return { ok: false, status: 500, message: "Failed to load the post" };
  }

  // Hidden posts look the same as missing ones.
  if (!data || !(await canViewPost(supabase, viewerId, data as PostRow))) {
    return { ok: false, status: 404, message: "Post not found" };
  }

  return { ok: true, post: data as PostRow };
}

/* ---------------- storage ---------------- */

async function signPaths(supabase: SupabaseClient, paths: string[]): Promise<Map<string, string>> {
  const urls = new Map<string, string>();

  if (paths.length === 0) {
    return urls;
  }

  const { data, error } = await supabase.storage.from(POST_BUCKET).createSignedUrls(paths, SIGNED_URL_SECONDS);

  if (error) {
    console.error("Failed to sign post media:", error);
    return urls;
  }

  for (const item of data ?? []) {
    if (item.path && item.signedUrl) {
      urls.set(item.path, item.signedUrl);
    }
  }

  return urls;
}

/** First bytes of an uploaded file, or null if it isn't there. */
export async function readFileStart(supabase: SupabaseClient, path: string): Promise<Uint8Array | null> {
  const { data, error } = await supabase.storage.from(POST_BUCKET).createSignedUrl(path, 60);

  if (error || !data?.signedUrl) {
    return null;
  }

  try {
    const response = await fetch(data.signedUrl, { headers: { Range: "bytes=0-31" } });

    if (!response.ok) {
      return null;
    }

    return new Uint8Array(await response.arrayBuffer()).slice(0, 32);
  } catch (error) {
    console.error("Failed to read uploaded file:", error);
    return null;
  }
}

/** Delete a post's files (errors are logged, not thrown). */
export async function removePostFiles(supabase: SupabaseClient, paths: string[]) {
  if (paths.length === 0) {
    return;
  }

  const { error } = await supabase.storage.from(POST_BUCKET).remove(paths);

  if (error) {
    console.error("Failed to remove post files:", error);
  }
}

export function mediaPaths(post: Pick<PostRow, "media">): string[] {
  return (post.media ?? []).map((item) => item.path).filter(Boolean);
}

/* ---------------- mapping ---------------- */

async function loadProfiles(supabase: SupabaseClient, ids: string[]): Promise<Map<string, Profile>> {
  if (ids.length === 0) {
    return new Map();
  }

  const { data, error } = await supabase.from("profiles").select(PROFILE_SELECT).in("id", ids);

  if (error) {
    throw new Error(`Failed to load profiles: ${error.message}`);
  }

  return new Map(((data ?? []) as ProfileRow[]).map((row) => [row.id, mapProfileRow(row)]));
}

/** Rows → ApiPost with authors, signed media URLs and my likes. */
export async function toApiPosts(supabase: SupabaseClient, viewerId: string, rows: PostRow[]): Promise<ApiPost[]> {
  if (rows.length === 0) {
    return [];
  }

  const [profiles, likes, urls] = await Promise.all([
    loadProfiles(supabase, [...new Set(rows.map((row) => row.user_id))]),
    supabase
      .from("post_likes")
      .select("post_id")
      .eq("user_id", viewerId)
      .in(
        "post_id",
        rows.map((row) => row.id),
      ),
    signPaths(supabase, rows.flatMap(mediaPaths)),
  ]);

  const liked = new Set(((likes.data ?? []) as { post_id: string }[]).map((row) => row.post_id));
  const posts: ApiPost[] = [];

  for (const row of rows) {
    const author = profiles.get(row.user_id);

    if (!author) {
      continue;
    }

    posts.push({
      id: row.id,
      author,
      caption: row.caption,
      visibility: row.visibility,
      media: (row.media ?? []).map((item) => ({
        kind: item.kind,
        url: urls.get(item.path) ?? null,
        width: item.width ?? null,
        height: item.height ?? null,
      })),
      likeCount: row.like_count,
      commentCount: row.comment_count,
      likedByMe: liked.has(row.id),
      createdAt: row.created_at,
      editedAt: row.edited_at,
      isMine: row.user_id === viewerId,
    });
  }

  return posts;
}

export interface CommentRow {
  id: string;
  post_id: string;
  user_id: string;
  content: string;
  created_at: string;
}

export const COMMENT_SELECT = "id, post_id, user_id, content, created_at";

export async function toApiComments(
  supabase: SupabaseClient,
  viewerId: string,
  postOwnerId: string,
  rows: CommentRow[],
): Promise<ApiComment[]> {
  const profiles = await loadProfiles(supabase, [...new Set(rows.map((row) => row.user_id))]);

  return rows.flatMap((row) => {
    const author = profiles.get(row.user_id);

    return author
      ? [
          {
            id: row.id,
            author,
            content: row.content,
            createdAt: row.created_at,
            canDelete: row.user_id === viewerId || postOwnerId === viewerId,
          },
        ]
      : [];
  });
}

/* ---------------- feeds ---------------- */

export interface PostPage {
  posts: ApiPost[];
  /** Pass as `before` for the next page; null at the end. */
  nextCursor: string | null;
}

/**
 * Home feed (me + friends) or one person's posts, newest first.
 * `before` is the createdAt of the last post already shown.
 */
export async function loadPosts(
  supabase: SupabaseClient,
  viewerId: string,
  options: { authorId?: string; before?: string | null } = {},
): Promise<PostPage> {
  let query = supabase.from("posts").select(POST_SELECT);

  if (options.authorId && options.authorId !== viewerId) {
    const [blocked, friendIds] = await Promise.all([
      getBlockedUserIds(supabase, viewerId),
      getFriendIds(supabase, viewerId),
    ]);

    if (blocked.has(options.authorId)) {
      return { posts: [], nextCursor: null };
    }

    query = query.eq("user_id", options.authorId);

    if (!friendIds.includes(options.authorId)) {
      query = query.eq("visibility", "public");
    }
  } else if (options.authorId) {
    query = query.eq("user_id", viewerId);
  } else {
    const friendIds = await getFriendIds(supabase, viewerId);
    query = query.in("user_id", [viewerId, ...friendIds]);
  }

  if (options.before) {
    query = query.lt("created_at", options.before);
  }

  // One extra row tells whether there is a next page.
  const { data, error } = await query.order("created_at", { ascending: false }).limit(POSTS_PAGE_SIZE + 1);

  if (error) {
    throw new Error(`Failed to load posts: ${error.message}`);
  }

  const rows = (data ?? []) as PostRow[];
  const page = rows.slice(0, POSTS_PAGE_SIZE);

  return {
    posts: await toApiPosts(supabase, viewerId, page),
    nextCursor: rows.length > POSTS_PAGE_SIZE ? page[page.length - 1].created_at : null,
  };
}

/** Valid ISO date for a cursor, or null. */
export function readCursor(value: string | null): string | null {
  if (!value || value.length > 40 || Number.isNaN(Date.parse(value))) {
    return null;
  }

  return value;
}
