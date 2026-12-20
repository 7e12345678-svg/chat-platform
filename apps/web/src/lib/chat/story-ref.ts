/* ============================================================
 * STORY REPLIES IN CHAT
 *
 * A reply or reaction to a story is a normal direct message
 * with messages.story_ref: a small copy of the story, so the
 * bubble can show what was answered even after it expires.
 * Safe for the browser (no server imports).
 * ============================================================ */

export const STORY_REACTIONS = ["❤️", "😂", "😮", "😢", "👏", "🔥"] as const;

export interface StoryRef {
  storyId: string;
  ownerId: string;
  kind: "image" | "text" | "video";
  text: string | null;
  background: string;
  /** Private storage path (photo / video stories). */
  imagePath: string | null;
  /** Set when the message is a quick reaction. */
  reaction?: string;
}

/** What the API sends to the browser. */
export interface ApiStoryRef {
  storyId: string;
  ownerId: string;
  kind: "image" | "text" | "video";
  text: string | null;
  background: string;
  /** Signed URL (photo or video) while the story is live, else null. */
  imageUrl: string | null;
  /** The story is gone (expired or deleted). */
  expired: boolean;
  reaction?: string;
}

export function readStoryRef(value: unknown): StoryRef | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const raw = value as Record<string, unknown>;

  if (typeof raw.storyId !== "string" || typeof raw.ownerId !== "string") {
    return null;
  }

  return {
    storyId: raw.storyId,
    ownerId: raw.ownerId,
    kind: raw.kind === "image" || raw.kind === "video" ? raw.kind : "text",
    text: typeof raw.text === "string" ? raw.text : null,
    background: typeof raw.background === "string" ? raw.background : "indigo",
    imagePath: typeof raw.imagePath === "string" ? raw.imagePath : null,
    ...(typeof raw.reaction === "string" ? { reaction: raw.reaction } : {}),
  };
}

/**
 * Label template for the bubble: use with t(label, { emoji }).
 * e.g. "Reacted {emoji} to your story".
 */
export function describeStoryRef(ref: Pick<StoryRef, "reaction">, mine: boolean): string {
  if (ref.reaction) {
    return mine ? "Reacted {emoji} to their story" : "Reacted {emoji} to your story";
  }

  return mine ? "You replied to their story" : "Replied to your story";
}
