import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { getBlockedUserIds } from "@/lib/chat/blocks";
import { isUuid, mapProfileRow, PROFILE_SELECT, type Profile, type ProfileRow } from "@/lib/profiles/profile";

/* ============================================================
 * STORIES
 *
 * 24-hour photo or text posts. Visible to the owner and their
 * friends (accepted friend requests), never across a block.
 * Images live in the private "stories" bucket and are served
 * with short-lived signed URLs.
 * ============================================================ */

export const STORY_BUCKET = "stories";
export const MAX_STORY_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_STORY_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_STORY_VIDEO_SECONDS = 60;

/** Video upload types → file extension. */
export const STORY_VIDEO_TYPES: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

export type StoryKind = "image" | "text" | "video";
export const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;
const SIGNED_URL_SECONDS = 60 * 60;

/** Text story backgrounds (keys; the client maps them to colors). */
export const STORY_BACKGROUNDS = ["indigo", "sunset", "ocean", "forest", "berry", "night"] as const;
export type StoryBackground = (typeof STORY_BACKGROUNDS)[number];

export const TextStorySchema = z.object({
  text: z.string().trim().min(1, "Write something").max(500, "At most 500 characters"),
  background: z.enum(STORY_BACKGROUNDS).optional().default("indigo"),
});

export const StoryCaptionSchema = z.string().trim().max(500, "At most 500 characters");

/** Ask for a signed upload URL for a story video. */
export const StoryUploadSchema = z.object({
  type: z.string(),
  size: z.number().int(),
});

/** Validation message for a story video, or null when fine. */
export function storyVideoProblem(file: { type: string; size: number }): string | null {
  if (!STORY_VIDEO_TYPES[file.type]) return "Videos must be MP4, WebM or MOV";
  if (file.size <= 0) return "This file is empty";
  if (file.size > MAX_STORY_VIDEO_BYTES) return "Videos can be at most 50 MB";
  return null;
}

/** POST /api/stories (JSON) for an uploaded video. */
export const VideoStorySchema = z.object({
  kind: z.literal("video"),
  path: z.string().max(200),
  durationMs: z
    .number()
    .int()
    .min(1)
    .max(MAX_STORY_VIDEO_SECONDS * 1000 + 999, `Videos can be at most ${MAX_STORY_VIDEO_SECONDS} seconds`),
  caption: StoryCaptionSchema.optional().default(""),
});

/** "<me>/<uuid>.<mp4|webm|mov>": a video in my own folder. */
export function isOwnStoryVideoPath(path: string, userId: string): boolean {
  const match = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\.(mp4|webm|mov)$/.exec(path);
  return Boolean(match && match[1] === userId && isUuid(match[2]));
}

export interface StoryRow {
  id: string;
  user_id: string;
  kind: StoryKind;
  /** Photo or video path in the "stories" bucket. */
  image_path: string | null;
  text: string | null;
  background: string | null;
  duration_ms: number | null;
  created_at: string;
  expires_at: string;
}

export const STORY_SELECT = "id, user_id, kind, image_path, text, background, duration_ms, created_at, expires_at";

export interface ApiStory {
  id: string;
  kind: StoryKind;
  imageUrl: string | null;
  /** Video stories: signed video URL and length. */
  videoUrl?: string | null;
  durationMs?: number | null;
  text: string | null;
  background: StoryBackground;
  createdAt: string;
  expiresAt: string;
  /** I have seen it (always true for my own). */
  viewed: boolean;
  /** Own stories only. */
  viewCount?: number;
}

export interface StoryGroup {
  user: Profile;
  stories: ApiStory[];
  /** At least one story I haven't seen. */
  hasUnseen: boolean;
}

export interface StoryFeed {
  mine: StoryGroup | null;
  friends: StoryGroup[];
}

/* ---------------- images ---------------- */

/** Detect the real image type from its first bytes. */
export function sniffImageType(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/gif" | "image/webp" | null {
  const starts = (...values: number[]) => values.every((value, index) => bytes[index] === value);

  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }

  return null;
}

export const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
};

/* ---------------- audience ---------------- */

/** Accepted friends, minus anyone blocked either way. */
export async function getFriendIds(supabase: SupabaseClient, userId: string): Promise<string[]> {
  const [{ data, error }, blocked] = await Promise.all([
    supabase
      .from("friend_requests")
      .select("requester_id, addressee_id")
      .eq("status", "accepted")
      .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`),
    getBlockedUserIds(supabase, userId),
  ]);

  if (error) {
    throw new Error(`Failed to load friends: ${error.message}`);
  }

  const ids = new Set<string>();

  for (const row of (data ?? []) as { requester_id: string; addressee_id: string }[]) {
    const other = row.requester_id === userId ? row.addressee_id : row.requester_id;

    if (other !== userId && !blocked.has(other)) {
      ids.add(other);
    }
  }

  return [...ids];
}

/** Owners who hid their stories from `viewerId`. */
async function getOwnersHidingFrom(supabase: SupabaseClient, viewerId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("story_hidden")
    .select("owner_id")
    .eq("hidden_user_id", viewerId);

  if (error) {
    console.error("Failed to load hidden stories:", error);
    return new Set();
  }

  return new Set(((data ?? []) as { owner_id: string }[]).map((row) => row.owner_id));
}

/** Friends whose stories I muted. */
export async function getMutedStoryUserIds(supabase: SupabaseClient, userId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("story_mutes")
    .select("muted_user_id")
    .eq("user_id", userId);

  if (error) {
    console.error("Failed to load muted stories:", error);
    return new Set();
  }

  return new Set(((data ?? []) as { muted_user_id: string }[]).map((row) => row.muted_user_id));
}

/** People I hid my stories from. */
export async function getHiddenFromIds(supabase: SupabaseClient, ownerId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("story_hidden")
    .select("hidden_user_id")
    .eq("owner_id", ownerId);

  if (error) {
    console.error("Failed to load story audience:", error);
    return new Set();
  }

  return new Set(((data ?? []) as { hidden_user_id: string }[]).map((row) => row.hidden_user_id));
}

/** May `viewerId` see stories posted by `ownerId`? */
export async function canViewStories(
  supabase: SupabaseClient,
  viewerId: string,
  ownerId: string,
): Promise<boolean> {
  if (viewerId === ownerId) {
    return true;
  }

  const [friendIds, hiding] = await Promise.all([
    getFriendIds(supabase, viewerId),
    getOwnersHidingFrom(supabase, viewerId),
  ]);

  return friendIds.includes(ownerId) && !hiding.has(ownerId);
}

/* ---------------- feed ---------------- */

async function signImages(supabase: SupabaseClient, paths: string[]): Promise<Map<string, string>> {
  const urls = new Map<string, string>();

  if (paths.length === 0) {
    return urls;
  }

  const { data, error } = await supabase.storage.from(STORY_BUCKET).createSignedUrls(paths, SIGNED_URL_SECONDS);

  if (error) {
    console.error("Failed to sign story images:", error);
    return urls;
  }

  for (const item of data ?? []) {
    if (item.path && item.signedUrl) {
      urls.set(item.path, item.signedUrl);
    }
  }

  return urls;
}

function toBackground(value: string | null): StoryBackground {
  return (STORY_BACKGROUNDS as readonly string[]).includes(value ?? "")
    ? (value as StoryBackground)
    : "indigo";
}

/** Live stories of me and my friends, grouped per person. */
export async function loadStoryFeed(supabase: SupabaseClient, userId: string): Promise<StoryFeed> {
  const [allFriendIds, hiding, muted] = await Promise.all([
    getFriendIds(supabase, userId),
    getOwnersHidingFrom(supabase, userId),
    getMutedStoryUserIds(supabase, userId),
  ]);
  // Not friends who hid their stories from me, nor ones I muted.
  const friendIds = allFriendIds.filter((id) => !hiding.has(id) && !muted.has(id));
  const ownerIds = [userId, ...friendIds];

  const { data: storyData, error } = await supabase
    .from("stories")
    .select(STORY_SELECT)
    .in("user_id", ownerIds)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(`Failed to load stories: ${error.message}`);
  }

  const rows = (storyData ?? []) as StoryRow[];

  if (rows.length === 0) {
    return { mine: null, friends: [] };
  }

  const storyIds = rows.map((row) => row.id);
  const myStoryIds = rows.filter((row) => row.user_id === userId).map((row) => row.id);
  const posterIds = [...new Set(rows.map((row) => row.user_id))];

  const [profilesResult, myViewsResult, viewsOfMineResult, urls] = await Promise.all([
    supabase.from("profiles").select(PROFILE_SELECT).in("id", posterIds),
    supabase.from("story_views").select("story_id").eq("viewer_id", userId).in("story_id", storyIds),
    myStoryIds.length > 0
      ? supabase.from("story_views").select("story_id").in("story_id", myStoryIds)
      : Promise.resolve({ data: [], error: null }),
    signImages(
      supabase,
      rows.map((row) => row.image_path).filter((path): path is string => Boolean(path)),
    ),
  ]);

  const profiles = new Map(
    ((profilesResult.data ?? []) as ProfileRow[]).map((row) => [row.id, mapProfileRow(row)]),
  );
  const seen = new Set(((myViewsResult.data ?? []) as { story_id: string }[]).map((row) => row.story_id));
  const viewCounts = new Map<string, number>();

  for (const row of (viewsOfMineResult.data ?? []) as { story_id: string }[]) {
    viewCounts.set(row.story_id, (viewCounts.get(row.story_id) ?? 0) + 1);
  }

  const groups = new Map<string, StoryGroup>();

  for (const row of rows) {
    const user = profiles.get(row.user_id);

    if (!user) {
      continue;
    }

    const mine = row.user_id === userId;
    const mediaUrl = row.image_path ? (urls.get(row.image_path) ?? null) : null;
    const story: ApiStory = {
      id: row.id,
      kind: row.kind,
      imageUrl: row.kind === "video" ? null : mediaUrl,
      ...(row.kind === "video" ? { videoUrl: mediaUrl, durationMs: row.duration_ms } : {}),
      text: row.text,
      background: toBackground(row.background),
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      viewed: mine || seen.has(row.id),
      ...(mine ? { viewCount: viewCounts.get(row.id) ?? 0 } : {}),
    };

    const group = groups.get(row.user_id) ?? { user, stories: [], hasUnseen: false };
    group.stories.push(story);
    group.hasUnseen ||= !story.viewed;
    groups.set(row.user_id, group);
  }

  const mine = groups.get(userId) ?? null;
  groups.delete(userId);

  // Unseen first, then the most recent poster first.
  const friends = [...groups.values()].sort((a, b) => {
    if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
    return b.stories.at(-1)!.createdAt.localeCompare(a.stories.at(-1)!.createdAt);
  });

  return { mine, friends };
}

/** Delete a user's expired stories and their images. */
export async function deleteExpiredStories(supabase: SupabaseClient, userId: string) {
  const { data } = await supabase
    .from("stories")
    .select("id, image_path")
    .eq("user_id", userId)
    .lte("expires_at", new Date().toISOString());

  const rows = (data ?? []) as { id: string; image_path: string | null }[];

  if (rows.length === 0) {
    return;
  }

  const paths = rows.map((row) => row.image_path).filter((path): path is string => Boolean(path));

  if (paths.length > 0) {
    await supabase.storage.from(STORY_BUCKET).remove(paths);
  }

  await supabase
    .from("stories")
    .delete()
    .in(
      "id",
      rows.map((row) => row.id),
    );
}
