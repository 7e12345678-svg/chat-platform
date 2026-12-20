import type { Profile } from "@/lib/profiles/profile";

/* ============================================================
 * STORIES: the part the browser uses too
 *
 * No zod or database code here. The server side is stories.ts.
 * ============================================================ */

export const MAX_STORY_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_STORY_VIDEO_SECONDS = 60;

/** Video upload types → file extension. */
export const STORY_VIDEO_TYPES: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

export type StoryKind = "image" | "text" | "video";

/** Text story backgrounds (keys; the client maps them to colors). */
export const STORY_BACKGROUNDS = ["indigo", "sunset", "ocean", "forest", "berry", "night"] as const;
export type StoryBackground = (typeof STORY_BACKGROUNDS)[number];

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
