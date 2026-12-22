import type { SupabaseClient } from "@supabase/supabase-js";

import { isChatThemeId, isPhotoAccent, type ChatTheme } from "@/lib/chat/chat-themes";
import { IMAGE_BUCKET } from "@/lib/chat/message-api";
import { signUrls } from "@/lib/signed-urls";

/* ============================================================
 * CHAT THEMES ON THE SERVER (conversations.theme*)
 *
 * Read in their own query, so the chat list still loads (with
 * the normal look) before the chat-themes migration has run.
 * A photo background is a signed URL: only call this for chats
 * the viewer is a member of.
 * ============================================================ */

export const THEME_SELECT = "id, theme, theme_accent, theme_background_path";

export interface ThemeRow {
  id: string;
  theme: string | null;
  theme_accent: string | null;
  theme_background_path: string | null;
}

/** "column conversations.theme does not exist" (migration not run). */
export function isMissingThemeColumn(error: { code?: string; message?: string } | null): boolean {
  return Boolean(
    error &&
      (error.code === "42703" ||
        error.code === "PGRST204" ||
        /theme\w*.*(does not exist|schema cache)/i.test(error.message ?? "")),
  );
}

function toChatTheme(row: ThemeRow, urls: Map<string, string>): ChatTheme | null {
  if (row.theme === "photo") {
    return {
      id: "photo",
      accent: isPhotoAccent(row.theme_accent) ? row.theme_accent : null,
      backgroundUrl: row.theme_background_path ? (urls.get(row.theme_background_path) ?? null) : null,
    };
  }

  return isChatThemeId(row.theme) ? { id: row.theme, accent: null, backgroundUrl: null } : null;
}

/** Themes of these chats by id (chats with the normal look are left out). */
export async function loadConversationThemes(
  supabase: SupabaseClient,
  conversationIds: string[],
): Promise<Map<string, ChatTheme>> {
  if (conversationIds.length === 0) {
    return new Map();
  }

  const { data, error } = await supabase
    .from("conversations")
    .select(THEME_SELECT)
    .in("id", conversationIds)
    .not("theme", "is", null);

  if (error) {
    if (!isMissingThemeColumn(error)) {
      console.error("Failed to load chat themes:", error);
    }

    return new Map();
  }

  const rows = (data ?? []) as ThemeRow[];
  const urls = await signUrls(
    supabase,
    IMAGE_BUCKET,
    rows.flatMap((row) => (row.theme === "photo" && row.theme_background_path ? [row.theme_background_path] : [])),
  );

  return new Map(
    rows.flatMap((row) => {
      const theme = toChatTheme(row, urls);
      return theme ? [[row.id, theme] as const] : [];
    }),
  );
}

/** One chat's theme row, or an error (e.g. the migration hasn't run). */
export async function loadThemeRow(supabase: SupabaseClient, conversationId: string) {
  return supabase.from("conversations").select(THEME_SELECT).eq("id", conversationId).maybeSingle<ThemeRow>();
}

/** One chat's theme for a member (null = normal look, or not set up yet). */
export async function loadConversationTheme(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<ChatTheme | null> {
  const { data, error } = await loadThemeRow(supabase, conversationId);

  if (error) {
    if (!isMissingThemeColumn(error)) {
      console.error("Failed to load the chat theme:", error);
    }

    return null;
  }

  return data ? themeFromRow(supabase, data) : null;
}

/** A row as the API hands it out, with a signed photo URL. */
export async function themeFromRow(supabase: SupabaseClient, row: ThemeRow): Promise<ChatTheme | null> {
  const path = row.theme === "photo" ? row.theme_background_path : null;
  const urls = path ? await signUrls(supabase, IMAGE_BUCKET, [path]) : new Map<string, string>();

  return toChatTheme(row, urls);
}
