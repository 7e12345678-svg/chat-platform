import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCATION_PREVIEW } from "@/lib/chat/location";
import { z } from "zod";

import { isUuid } from "@/lib/profiles/profile";

/* ============================================================
 * CHAT ORGANIZATION (per user, private)
 *
 * conversation_settings: mute / archive / pin / folder.
 * chat_folders: the user's own folders ("Work", "Family"…).
 * Both tables are API-only (service role).
 * ============================================================ */

export interface ChatSettings {
  /** ISO time the mute ends; null = not muted. */
  mutedUntil: string | null;
  archivedAt: string | null;
  pinnedAt: string | null;
  folderId: string | null;
}

export interface ChatFolder {
  id: string;
  name: string;
  position: number;
}

interface SettingsRow {
  conversation_id: string;
  muted_until: string | null;
  archived_at: string | null;
  pinned_at: string | null;
  folder_id: string | null;
}

export const EMPTY_SETTINGS: ChatSettings = {
  mutedUntil: null,
  archivedAt: null,
  pinnedAt: null,
  folderId: null,
};

export const MAX_PINNED_CHATS = 5;
export const MAX_FOLDERS = 10;

/** "Muted forever" is stored as a far-future time. */
export const FOREVER = "9999-12-31T00:00:00.000Z";

export function isMuted(settings: ChatSettings | null | undefined, now: number = Date.now()): boolean {
  if (!settings?.mutedUntil) {
    return false;
  }

  return new Date(settings.mutedUntil).getTime() > now;
}

export function mapSettingsRow(row: SettingsRow): ChatSettings {
  return {
    mutedUntil: row.muted_until,
    archivedAt: row.archived_at,
    pinnedAt: row.pinned_at,
    folderId: row.folder_id,
  };
}

/**
 * Settings of one user for some conversations. A failure only
 * logs: the chat list still loads without them.
 */
export async function loadChatSettings(
  supabase: SupabaseClient,
  userId: string,
  conversationIds: string[],
): Promise<Map<string, ChatSettings>> {
  const result = new Map<string, ChatSettings>();

  if (conversationIds.length === 0) {
    return result;
  }

  const { data, error } = await supabase
    .from("conversation_settings")
    .select("conversation_id, muted_until, archived_at, pinned_at, folder_id")
    .eq("user_id", userId)
    .in("conversation_id", conversationIds);

  if (error) {
    console.error("Failed to load chat settings:", error);
    return result;
  }

  for (const row of (data ?? []) as SettingsRow[]) {
    result.set(row.conversation_id, mapSettingsRow(row));
  }

  return result;
}

/** Of these users, the ones who muted the conversation right now. */
export async function getMutedUserIds(
  supabase: SupabaseClient,
  conversationId: string,
  userIds: string[],
): Promise<Set<string>> {
  if (userIds.length === 0) {
    return new Set();
  }

  const { data, error } = await supabase
    .from("conversation_settings")
    .select("user_id")
    .eq("conversation_id", conversationId)
    .in("user_id", userIds)
    .gt("muted_until", new Date().toISOString());

  if (error) {
    console.error("Failed to load muted members:", error);
    return new Set();
  }

  return new Set(((data ?? []) as { user_id: string }[]).map((row) => row.user_id));
}

/* ------------------------------------------------------------
 * Input
 * ------------------------------------------------------------ */

/**
 * PATCH body. muteMinutes: null = unmute, -1 = forever,
 * otherwise 1 minute … 1 year.
 */
export const SettingsPatchSchema = z
  .object({
    muteMinutes: z.union([z.null(), z.literal(-1), z.number().int().min(1).max(525_600)]).optional(),
    archived: z.boolean().optional(),
    pinned: z.boolean().optional(),
    folderId: z.string().refine(isUuid, "Invalid folder").nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");

export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

export function muteUntil(minutes: number | null, now: number = Date.now()): string | null {
  if (minutes === null) {
    return null;
  }

  if (minutes === -1) {
    return FOREVER;
  }

  return new Date(now + minutes * 60_000).toISOString();
}

export const FolderNameSchema = z
  .string()
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .pipe(z.string().min(1, "Folder name is required").max(30, "Folder name is too long"));

/* ------------------------------------------------------------
 * Search
 * ------------------------------------------------------------ */

/** Escape % _ \ for ILIKE, so the query is matched literally. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export const SearchQuerySchema = z
  .string()
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .pipe(z.string().min(2, "Type at least 2 characters").max(100, "Search is too long"));

/* ------------------------------------------------------------
 * Message hits (search results, starred messages)
 * ------------------------------------------------------------ */

export const HIT_SELECT =
  "id, conversation_id, sender_id, content, image_url, created_at, deleted_at, file_name, voice_duration_ms, sticker, gif_url, has_poll, call_info, location";

export interface HitRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string | null;
  image_url: string | null;
  created_at: string;
  deleted_at: string | null;
  file_name: string | null;
  voice_duration_ms: number | null;
  sticker: string | null;
  gif_url: string | null;
  has_poll: boolean | null;
  call_info: unknown;
  location?: unknown;
}

/** A message shown in search results or the starred list. */
export interface MessageHit {
  messageId: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  isMine: boolean;
  text: string;
  createdAt: string;
  /** Starred list only. */
  starredAt?: string;
}

export function hitText(row: HitRow): string {
  if (row.has_poll) return `📊 ${row.content ?? ""}`.trim();
  if (row.call_info) return "📞 Call";
  if (row.sticker) return row.sticker;
  if (row.gif_url) return "GIF";
  if (row.location) return LOCATION_PREVIEW;
  if (row.content) return row.content;
  if (row.image_url) return "📷 Photo";
  if (row.voice_duration_ms != null) return "🎤 Voice message";
  if (row.file_name) return `📎 ${row.file_name}`;
  return "";
}

/** Conversation ids the user belongs to. */
export async function getMyConversationIds(
  supabase: SupabaseClient,
  userId: string,
): Promise<string[] | null> {
  const { data, error } = await supabase
    .from("conversation_members")
    .select("conversation_id")
    .eq("user_id", userId);

  if (error) {
    console.error("Failed to load memberships:", error);
    return null;
  }

  return [...new Set(((data ?? []) as { conversation_id: string }[]).map((row) => row.conversation_id))];
}

/** Rows → hits with sender names. */
export async function toMessageHits(
  supabase: SupabaseClient,
  rows: HitRow[],
  viewerId: string,
): Promise<MessageHit[]> {
  const senderIds = [...new Set(rows.map((row) => row.sender_id).filter(isUuid))];
  const names = new Map<string, string>();

  if (senderIds.length > 0) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, display_name, username")
      .in("id", senderIds);

    if (error) {
      console.error("Failed to load sender names:", error);
    }

    for (const row of (data ?? []) as { id: string; display_name: string | null; username: string }[]) {
      names.set(row.id, row.display_name || row.username);
    }
  }

  return rows.map((row) => ({
    messageId: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    senderName: names.get(row.sender_id) ?? "Unknown",
    isMine: row.sender_id === viewerId,
    text: hitText(row),
    createdAt: row.created_at,
  }));
}
