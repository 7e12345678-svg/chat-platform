import { z } from "zod";

/* ============================================================
 * PROFILE TYPES
 * ============================================================ */

/** Row shape of public.profiles. */
export interface ProfileRow {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  last_seen_at?: string | null;
  status_text?: string | null;
  status_emoji?: string | null;
  status_expires_at?: string | null;
}

/** Custom status ("🎯 In a meeting"). */
export interface UserStatus {
  emoji: string | null;
  text: string | null;
  /** ISO time it clears, or null = until changed. */
  expiresAt: string | null;
}

/** Profile shape sent to the browser. */
export interface Profile {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  /** Last heartbeat from an open app tab (ISO), for "last seen". */
  lastSeenAt?: string | null;
  /** Present only while a status is set and not expired. */
  status?: UserStatus;
  /** Own profile only: may open /admin. */
  isAdmin?: boolean;
}

export const PROFILE_SELECT =
  "id, username, display_name, avatar_url, last_seen_at, status_text, status_emoji, status_expires_at";

/** The row's status, or null when none / expired. */
export function readStatus(row: ProfileRow, now = Date.now()): UserStatus | null {
  const text = row.status_text?.trim() || null;
  const emoji = row.status_emoji?.trim() || null;

  if (!text && !emoji) {
    return null;
  }

  const expiresAt = row.status_expires_at ?? null;

  if (expiresAt && Date.parse(expiresAt) <= now) {
    return null;
  }

  return { emoji, text, expiresAt };
}

/** "🎯 In a meeting" */
export function formatStatus(status: UserStatus | null | undefined): string {
  return status ? [status.emoji, status.text].filter(Boolean).join(" ") : "";
}

export function mapProfileRow(row: ProfileRow): Profile {
  const status = readStatus(row);

  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    lastSeenAt: row.last_seen_at ?? null,
    ...(status ? { status } : {}),
  };
}

export const StatusInputSchema = z
  .object({
    emoji: z.string().trim().max(16).nullable().optional(),
    text: z.string().trim().max(80, "Status must be at most 80 characters").nullable().optional(),
    /** Minutes until it clears; null/absent = never. Max 7 days. */
    clearAfterMinutes: z.number().int().min(1).max(7 * 24 * 60).nullable().optional(),
  })
  .nullable();

/** First visible character of a name, for avatar fallbacks. */
/* ------------------------------------------------------------
 * Own profile only: who may start a direct chat with me.
 * ------------------------------------------------------------ */

export type MessagePrivacy = "everyone" | "friends";

export const MessagePrivacySchema = z.enum(["everyone", "friends"]);

export interface OwnProfile extends Profile {
  messagePrivacy: MessagePrivacy;
}

export const OWN_PROFILE_SELECT = `${PROFILE_SELECT}, message_privacy`;

export function mapOwnProfileRow(
  row: ProfileRow & { message_privacy?: string | null },
): OwnProfile {
  return {
    ...mapProfileRow(row),
    messagePrivacy: row.message_privacy === "friends" ? "friends" : "everyone",
  };
}

export function getInitial(name: string | null | undefined): string {
  const first = Array.from((name ?? "").trim())[0];

  return first ? first.toUpperCase() : "?";
}

/* ============================================================
 * VALIDATION
 *
 * Mirrors the CHECK constraints in
 * supabase/migrations/20261219000000_private_messenger.sql
 * ============================================================ */

export const UsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9_]{3,20}$/,
    "Username must be 3–20 characters: lowercase letters, numbers or _",
  );

export const DisplayNameSchema = z
  .string()
  .trim()
  .min(1, "Display name is required")
  .max(50, "Display name must be at most 50 characters");

/* ============================================================
 * IDS
 * ============================================================ */

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * profiles.id is a uuid column; querying it with a non-uuid
 * (legacy ids such as "test-user-id") makes Postgres error.
 */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/**
 * Stable key for a one-to-one conversation between two users,
 * independent of who started it.
 */
export function getDirectKey(userIdA: string, userIdB: string): string {
  return [userIdA, userIdB].sort().join(":");
}
