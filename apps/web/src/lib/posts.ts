import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { getBlockedUserIds } from "@/lib/chat/blocks";
import {
  EXTENSION_KIND,
  extractHashtags,
  isPostReaction,
  MAX_CAPTION_LENGTH,
  MAX_COMMENT_LENGTH,
  MAX_POST_MEDIA,
  MAX_REEL_SECONDS,
  POST_BUCKET,
  POST_REACTIONS,
  POSTS_PAGE_SIZE,
  type ApiComment,
  type ApiPost,
  type MediaKind,
  type PostReaction,
  type PostVisibility,
} from "@/lib/posts-shared";
import { isUuid, mapProfileRow, PROFILE_SELECT, type Profile, type ProfileRow } from "@/lib/profiles/profile";
import { escapeLikePattern } from "@/lib/profiles/search";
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
 * supabase/migrations/20261226000000_posts_feed.sql and
 * supabase/migrations/20261227000000_profiles_reels_activity.sql
 * ============================================================ */

export * from "@/lib/posts-shared";

const SIGNED_URL_SECONDS = 60 * 60;

/* ---------------- input ---------------- */

export const UploadRequestSchema = z.object({
  files: z
    .array(z.object({ type: z.string().max(100), size: z.number().int() }))
    .min(1, "Choose at least one photo or video")
    // Each video may bring a poster image.
    .max(MAX_POST_MEDIA * 2, `At most ${MAX_POST_MEDIA} photos or videos`),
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
      .array(
        z.object({
          path: z.string().max(200),
          width: dimension,
          height: dimension,
          posterPath: z.string().max(200).optional(),
          duration: z.number().min(0).max(24 * 60 * 60).optional(),
        }),
      )
      .max(MAX_POST_MEDIA, `At most ${MAX_POST_MEDIA} photos or videos`)
      .optional()
      .default([]),
    isReel: z.boolean().optional().default(false),
    /** now: share; draft: keep for later; schedule: share at scheduledAt. */
    publish: z.enum(["now", "draft", "schedule"]).optional().default("now"),
    scheduledAt: z.string().datetime({ offset: true }).optional(),
  })
  .refine((value) => value.caption.length > 0 || value.media.length > 0, "Write something or add a photo or video")
  .refine((value) => value.publish !== "schedule" || value.scheduledAt, {
    message: "Pick a time to share it",
    path: ["scheduledAt"],
  });

/* ---------------- drafts + scheduling ---------------- */

export const MIN_SCHEDULE_MS = 5 * 60 * 1000;
export const MAX_SCHEDULE_MS = 60 * 24 * 60 * 60 * 1000;

/** Why this time can't be used for a scheduled post, or null. */
export function scheduleProblem(iso: string, now = Date.now()): string | null {
  const time = Date.parse(iso);

  if (Number.isNaN(time)) return "Pick a time to share it";
  if (time < now + MIN_SCHEDULE_MS) return "Pick a time at least 5 minutes from now";
  if (time > now + MAX_SCHEDULE_MS) return "You can schedule up to 60 days ahead";
  return null;
}

/** Shared, and its time has come (not a draft, not still scheduled). */
export function isLivePost(post: { is_draft?: boolean | null; created_at?: string }, now = Date.now()): boolean {
  return !post.is_draft && (!post.created_at || Date.parse(post.created_at) <= now);
}

export const UpdatePostSchema = z
  .object({
    caption: z
      .string()
      .transform((value) => value.trim())
      .pipe(z.string().max(MAX_CAPTION_LENGTH, "The caption is too long"))
      .optional(),
    visibility: z.enum(["friends", "public"]).optional(),
    /** Drafts and scheduled posts: share now, back to drafts, or (re)schedule. */
    publish: z.enum(["now", "draft", "schedule"]).optional(),
    scheduledAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict()
  .refine(
    (value) => value.caption !== undefined || value.visibility !== undefined || value.publish !== undefined,
    "Nothing to change",
  )
  .refine((value) => value.publish !== "schedule" || value.scheduledAt, {
    message: "Pick a time to share it",
    path: ["scheduledAt"],
  });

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
  parentId: z.string().refine(isUuid, "Invalid comment").optional(),
});

export const ReactionInputSchema = z.object({
  /** null removes my reaction. */
  reaction: z.union([z.enum(POST_REACTIONS), z.null()]),
});

/** Reel rules: exactly one video, not too long. */
export function reelProblem(media: { kind: MediaKind; duration?: number }[]): string | null {
  if (media.length !== 1 || media[0].kind !== "video") {
    return "A reel is one video";
  }

  if ((media[0].duration ?? 0) > MAX_REEL_SECONDS + 1) {
    return `Reels can be at most ${MAX_REEL_SECONDS} seconds`;
  }

  return null;
}

export { extractHashtags };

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
  /** Videos: still image (also in my folder). */
  poster?: string;
  duration?: number;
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
  is_reel?: boolean;
  hashtags?: string[] | null;
  view_count?: number;
  reaction_counts?: Record<string, number> | null;
  is_draft?: boolean;
  notify_pending?: boolean;
}

export const POST_SELECT =
  "id, user_id, caption, media, visibility, like_count, comment_count, created_at, edited_at, is_reel, hashtags, view_count, reaction_counts, is_draft, notify_pending";

/* ---------------- access ---------------- */

/** May `viewerId` see this post? */
export async function canViewPost(
  supabase: SupabaseClient,
  viewerId: string,
  post: Pick<PostRow, "user_id" | "visibility"> & Partial<Pick<PostRow, "is_draft" | "created_at">>,
): Promise<boolean> {
  if (post.user_id === viewerId) {
    return true;
  }

  // Drafts and posts still scheduled: the author only.
  if (!isLivePost(post)) {
    return false;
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

/** Friends, people I follow and blocks of a viewer. */
export interface Audience {
  friendIds: string[];
  followingIds: string[];
  blocked: Set<string>;
}

export async function getFollowingIds(supabase: SupabaseClient, userId: string): Promise<string[]> {
  const { data, error } = await supabase.from("follows").select("followee_id").eq("follower_id", userId);

  if (error) {
    console.error("Failed to load follows:", error);
    return [];
  }

  return ((data ?? []) as { followee_id: string }[]).map((row) => row.followee_id);
}

export async function getAudience(supabase: SupabaseClient, viewerId: string): Promise<Audience> {
  const [friendIds, followingIds, blocked] = await Promise.all([
    getFriendIds(supabase, viewerId),
    getFollowingIds(supabase, viewerId),
    getBlockedUserIds(supabase, viewerId),
  ]);

  return { friendIds, followingIds: followingIds.filter((id) => !blocked.has(id)), blocked };
}

/** Same rule as canViewPost, for many rows at once. */
export function visibleWith(
  audience: Audience,
  viewerId: string,
  post: Pick<PostRow, "user_id" | "visibility"> & Partial<Pick<PostRow, "is_draft" | "created_at">>,
) {
  if (post.user_id === viewerId) return true;
  if (!isLivePost(post)) return false;
  if (audience.blocked.has(post.user_id)) return false;
  return post.visibility === "public" || audience.friendIds.includes(post.user_id);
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
export async function readFileStart(
  supabase: SupabaseClient,
  path: string,
  bucket: string = POST_BUCKET,
): Promise<Uint8Array | null> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 60);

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

/** Paths of a post's files, posters included. */
export function mediaPaths(post: Pick<PostRow, "media">): string[] {
  return (post.media ?? []).flatMap((item) => [item.path, item.poster ?? ""]).filter(Boolean);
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

function readReactions(counts: Record<string, number> | null | undefined): ApiPost["reactions"] {
  return Object.entries(counts ?? {})
    .filter((entry): entry is [PostReaction, number] => isPostReaction(entry[0]) && entry[1] > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([emoji, count]) => ({ emoji, count }));
}

/** Rows → ApiPost with authors, signed media URLs, my reaction and saves. */
export async function toApiPosts(supabase: SupabaseClient, viewerId: string, rows: PostRow[]): Promise<ApiPost[]> {
  if (rows.length === 0) {
    return [];
  }

  const ids = rows.map((row) => row.id);
  const [profiles, likes, saves, urls] = await Promise.all([
    loadProfiles(supabase, [...new Set(rows.map((row) => row.user_id))]),
    supabase.from("post_likes").select("post_id, reaction").eq("user_id", viewerId).in("post_id", ids),
    supabase.from("saved_posts").select("post_id").eq("user_id", viewerId).in("post_id", ids),
    signPaths(supabase, rows.flatMap(mediaPaths)),
  ]);

  const myReactions = new Map(
    ((likes.data ?? []) as { post_id: string; reaction?: string }[]).map((row) => [
      row.post_id,
      isPostReaction(row.reaction) ? row.reaction : ("❤️" as PostReaction),
    ]),
  );
  const saved = new Set(((saves.data ?? []) as { post_id: string }[]).map((row) => row.post_id));
  const posts: ApiPost[] = [];

  for (const row of rows) {
    const author = profiles.get(row.user_id);

    if (!author) {
      continue;
    }

    const myReaction = myReactions.get(row.id) ?? null;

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
        ...(item.kind === "video"
          ? { posterUrl: item.poster ? (urls.get(item.poster) ?? null) : null, duration: item.duration ?? null }
          : {}),
      })),
      likeCount: row.like_count,
      commentCount: row.comment_count,
      likedByMe: myReaction !== null,
      myReaction,
      reactions: readReactions(row.reaction_counts),
      isReel: Boolean(row.is_reel),
      isDraft: Boolean(row.is_draft),
      scheduledFor: !row.is_draft && Date.parse(row.created_at) > Date.now() ? row.created_at : null,
      viewCount: row.view_count ?? 0,
      saved: saved.has(row.id),
      hashtags: row.hashtags ?? [],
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
  parent_id?: string | null;
}

export const COMMENT_SELECT = "id, post_id, user_id, content, created_at, parent_id";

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
            parentId: row.parent_id ?? null,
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

export type FeedKind = "home" | "reels" | "explore" | "author" | "saved" | "drafts";

export interface FeedOptions {
  feed?: FeedKind;
  /** feed "author": whose posts. */
  authorId?: string;
  /** feed "author": reels only. */
  reelsOnly?: boolean;
  /** feed "explore": posts with this #hashtag. */
  tag?: string | null;
  /** feed "explore": captions containing this text. */
  search?: string | null;
  before?: string | null;
}

const idList = (ids: string[]) => `(${ids.join(",")})`;

/**
 * Newest first, 10 per page. `before` is the createdAt (saved:
 * savedAt) of the last post already shown.
 *   home     me, my friends, and public posts of people I follow
 *   reels    reels I may see
 *   explore  posts I may see from anyone (public + friends), or
 *            only those with #tag
 *   author   one person's posts I may see
 *   saved    posts I saved
 */
export async function loadPosts(
  supabase: SupabaseClient,
  viewerId: string,
  options: FeedOptions = {},
): Promise<PostPage> {
  const feed: FeedKind = options.feed ?? (options.authorId ? "author" : "home");

  if (feed === "saved") {
    return loadSavedPosts(supabase, viewerId, options.before ?? null);
  }

  if (feed === "drafts") {
    return loadUnpublishedPosts(supabase, viewerId, options.before ?? null);
  }

  const audience = await getAudience(supabase, viewerId);
  const mine = [viewerId, ...audience.friendIds];
  // Published posts only, in every feed (drafts have their own).
  let query = supabase.from("posts").select(POST_SELECT).eq("is_draft", false).lte("created_at", new Date().toISOString());

  if (feed === "author") {
    const authorId = options.authorId ?? viewerId;

    if (audience.blocked.has(authorId)) {
      return { posts: [], nextCursor: null };
    }

    query = query.eq("user_id", authorId);

    if (authorId !== viewerId && !audience.friendIds.includes(authorId)) {
      query = query.eq("visibility", "public");
    }

    if (options.reelsOnly) {
      query = query.eq("is_reel", true);
    }
  } else if (feed === "home") {
    query =
      audience.followingIds.length > 0
        ? query.or(
            `user_id.in.${idList(mine)},and(user_id.in.${idList(audience.followingIds)},visibility.eq.public)`,
          )
        : query.in("user_id", mine);
  } else {
    // Reels and explore: anything I may see.
    query = query.or(`visibility.eq.public,user_id.in.${idList(mine)}`);

    if (audience.blocked.size > 0) {
      query = query.not("user_id", "in", idList([...audience.blocked]));
    }

    if (feed === "reels") {
      query = query.eq("is_reel", true);
    } else if (options.tag) {
      query = query.contains("hashtags", [options.tag]);
    }

    if (feed === "explore" && options.search) {
      query = query.ilike("caption", `%${escapeLikePattern(options.search)}%`);
    }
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

/** My drafts and scheduled posts: scheduled (soonest last), then drafts. */
async function loadUnpublishedPosts(supabase: SupabaseClient, viewerId: string, before: string | null): Promise<PostPage> {
  let query = supabase
    .from("posts")
    .select(POST_SELECT)
    .eq("user_id", viewerId)
    .or(`is_draft.eq.true,created_at.gt.${new Date().toISOString()}`);

  if (before) {
    query = query.lt("created_at", before);
  }

  const { data, error } = await query.order("created_at", { ascending: false }).limit(POSTS_PAGE_SIZE + 1);

  if (error) {
    throw new Error(`Failed to load drafts: ${error.message}`);
  }

  const rows = (data ?? []) as PostRow[];
  const page = rows.slice(0, POSTS_PAGE_SIZE);

  return {
    posts: await toApiPosts(supabase, viewerId, page),
    nextCursor: rows.length > POSTS_PAGE_SIZE ? page[page.length - 1].created_at : null,
  };
}

/** Posts I saved (still visible to me), most recently saved first. */
async function loadSavedPosts(supabase: SupabaseClient, viewerId: string, before: string | null): Promise<PostPage> {
  let query = supabase.from("saved_posts").select("post_id, created_at").eq("user_id", viewerId);

  if (before) {
    query = query.lt("created_at", before);
  }

  const { data, error } = await query.order("created_at", { ascending: false }).limit(POSTS_PAGE_SIZE + 1);

  if (error) {
    throw new Error(`Failed to load saved posts: ${error.message}`);
  }

  const saves = (data ?? []) as { post_id: string; created_at: string }[];
  const page = saves.slice(0, POSTS_PAGE_SIZE);

  if (page.length === 0) {
    return { posts: [], nextCursor: null };
  }

  const [{ data: postData, error: postError }, audience] = await Promise.all([
    supabase
      .from("posts")
      .select(POST_SELECT)
      .in(
        "id",
        page.map((save) => save.post_id),
      ),
    getAudience(supabase, viewerId),
  ]);

  if (postError) {
    throw new Error(`Failed to load saved posts: ${postError.message}`);
  }

  const byId = new Map(((postData ?? []) as PostRow[]).map((row) => [row.id, row]));
  const rows = page
    .map((save) => byId.get(save.post_id))
    .filter((row): row is PostRow => Boolean(row) && visibleWith(audience, viewerId, row!));

  return {
    posts: await toApiPosts(supabase, viewerId, rows),
    nextCursor: saves.length > POSTS_PAGE_SIZE ? page[page.length - 1].created_at : null,
  };
}

/** Valid ISO date for a cursor, or null. */
export function readCursor(value: string | null): string | null {
  if (!value || value.length > 40 || Number.isNaN(Date.parse(value))) {
    return null;
  }

  return value;
}
