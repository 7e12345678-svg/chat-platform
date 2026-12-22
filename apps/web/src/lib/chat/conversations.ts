import type { SupabaseClient } from "@supabase/supabase-js";

import type { ChatTheme } from "@/lib/chat/chat-themes";
import { loadConversationThemes } from "@/lib/chat/conversation-theme";
import { stripFormatting } from "@/lib/chat/format";
import { EMPTY_SETTINGS, loadChatSettings, type ChatSettings } from "@/lib/chat/organize";

import {
  getInitial,
  isUuid,
  mapProfileRow,
  PROFILE_SELECT,
  type Profile,
  type ProfileRow,
} from "@/lib/profiles/profile";

/* ============================================================
 * TYPES
 * ============================================================ */

export type ConversationKind = "direct" | "group";

interface ConversationRow {
  id: string;
  name: string;
  fallback: string;
  online: boolean;
  kind: ConversationKind | null;
  created_at: string;
  updated_at: string;
}

interface MemberRow {
  conversation_id: string;
  user_id: string;
}

interface OverviewRow {
  conversation_id: string;
  unread_count: number | null;
  unread_mentions?: number | null;
  last_message_id: string | null;
  last_message_content: string | null;
  last_message_sender_id: string | null;
  last_message_at: string | null;
  last_message_has_image: boolean | null;
  last_message_file_name: string | null;
  last_message_deleted: boolean | null;
  last_message_is_voice?: boolean | null;
}

export interface ConversationLastMessage {
  id: string;
  text: string;
  senderId: string;
  isMine: boolean;
  createdAt: string;
}

/** Preview text of the newest message. */
function previewText(row: OverviewRow): string {
  if (row.last_message_deleted) {
    return "🚫 Message deleted";
  }

  if (row.last_message_content) {
    return stripFormatting(row.last_message_content);
  }

  if (row.last_message_has_image) {
    return "📷 Photo";
  }

  if (row.last_message_is_voice) {
    return "🎤 Voice message";
  }

  if (row.last_message_file_name) {
    return `📎 ${row.last_message_file_name}`;
  }

  return "";
}

/** Conversation as the current user sees it. */
export interface ConversationSummary {
  id: string;
  /** For direct conversations: the other person's display name. */
  name: string;
  fallback: string;
  online: boolean;
  kind: ConversationKind;
  /** The other member of a direct conversation, if known. */
  otherUser: Profile | null;
  /** All members, including the current user. */
  memberCount: number;
  /** Messages from others after my last_read_at. */
  unreadCount: number;
  /** Unread messages that @mention me. */
  unreadMentions: number;
  lastMessage: ConversationLastMessage | null;
  updatedAt: string;
  /** My private mute / archive / pin / folder settings. */
  settings: ChatSettings;
  /** The chat's look, shared by its members; null = normal. */
  theme: ChatTheme | null;
}

export const CONVERSATION_SELECT =
  "id, name, fallback, online, kind, created_at, updated_at";

export type LoadConversationsResult =
  | { ok: true; data: ConversationSummary[] }
  | { ok: false; message: string };

/* ============================================================
 * LOAD CONVERSATIONS FOR ONE USER
 *
 * Only conversations the user is a member of are returned,
 * newest activity first.
 *
 * `onlyConversationIds` narrows the result (used after
 * creating a conversation).
 * ============================================================ */

export async function loadConversationSummaries(
  supabase: SupabaseClient,
  userId: string,
  onlyConversationIds?: string[],
): Promise<LoadConversationsResult> {
  /* ----------------------------------------------------------
   * 1. Conversations the user belongs to.
   * ---------------------------------------------------------- */

  let membershipQuery = supabase
    .from("conversation_members")
    .select("conversation_id")
    .eq("user_id", userId);

  if (onlyConversationIds) {
    membershipQuery = membershipQuery.in(
      "conversation_id",
      onlyConversationIds,
    );
  }

  const { data: memberships, error: membershipError } =
    await membershipQuery;

  if (membershipError) {
    console.error("Failed to load memberships:", membershipError);
    return { ok: false, message: "Failed to load conversations" };
  }

  const conversationIds = [
    ...new Set(
      (memberships as Pick<MemberRow, "conversation_id">[]).map(
        (row) => row.conversation_id,
      ),
    ),
  ];

  if (conversationIds.length === 0) {
    return { ok: true, data: [] };
  }

  /* ----------------------------------------------------------
   * 2. Conversation rows + the other members.
   * ---------------------------------------------------------- */

  const [conversationResult, otherMembersResult, overviewResult, settingsById, themesById] = await Promise.all([
    supabase
      .from("conversations")
      .select(CONVERSATION_SELECT)
      .in("id", conversationIds)
      .order("updated_at", { ascending: false }),
    supabase
      .from("conversation_members")
      .select("conversation_id, user_id")
      .in("conversation_id", conversationIds)
      .neq("user_id", userId),
    supabase.rpc("get_conversation_overview", { p_user_id: userId }),
    loadChatSettings(supabase, userId, conversationIds),
    loadConversationThemes(supabase, conversationIds),
  ]);

  // Unread counts / previews are optional: the list still loads
  // if the overview function is missing.
  if (overviewResult.error) {
    console.error("Failed to load conversation overview:", overviewResult.error);
  }

  const overviewById = new Map(
    ((overviewResult.data ?? []) as OverviewRow[]).map((row) => [
      row.conversation_id,
      row,
    ]),
  );

  if (conversationResult.error || otherMembersResult.error) {
    console.error(
      "Failed to load conversations:",
      conversationResult.error ?? otherMembersResult.error,
    );
    return { ok: false, message: "Failed to load conversations" };
  }

  const conversations = conversationResult.data as ConversationRow[];
  const otherMembers = otherMembersResult.data as MemberRow[];

  /* ----------------------------------------------------------
   * 3. Profiles of the people in one-to-one chats. (Of a group
   *    the list only shows how many there are.)
   * ---------------------------------------------------------- */

  const directIds = new Set(
    conversations.filter((row) => row.kind === "direct").map((row) => row.id),
  );
  const otherUserIds = [
    ...new Set(
      otherMembers
        .filter((row) => directIds.has(row.conversation_id))
        .map((row) => row.user_id)
        .filter(isUuid),
    ),
  ];

  const profilesById = new Map<string, Profile>();

  if (otherUserIds.length > 0) {
    const { data: profiles, error: profilesError } = await supabase
      .from("profiles")
      .select(PROFILE_SELECT)
      .in("id", otherUserIds);

    if (profilesError) {
      // Names fall back to the stored conversation name.
      console.error("Failed to load member profiles:", profilesError);
    } else {
      for (const row of profiles as ProfileRow[]) {
        profilesById.set(row.id, mapProfileRow(row));
      }
    }
  }

  const otherMembersByConversation = new Map<string, string[]>();

  for (const row of otherMembers) {
    const list = otherMembersByConversation.get(row.conversation_id) ?? [];
    list.push(row.user_id);
    otherMembersByConversation.set(row.conversation_id, list);
  }

  /* ----------------------------------------------------------
   * 4. Shape for the current user.
   * ---------------------------------------------------------- */

  const data = conversations.map((row): ConversationSummary => {
    const kind: ConversationKind = row.kind === "direct" ? "direct" : "group";
    const others = otherMembersByConversation.get(row.id) ?? [];

    const otherUser =
      kind === "direct" && others.length === 1
        ? (profilesById.get(others[0]) ?? null)
        : null;

    const name = otherUser?.displayName || row.name || "Conversation";

    return {
      id: row.id,
      name,
      fallback: otherUser ? getInitial(otherUser.displayName) : row.fallback || getInitial(name),
      online: row.online,
      kind,
      otherUser,
      memberCount: others.length + 1,
      unreadCount: overviewById.get(row.id)?.unread_count ?? 0,
      unreadMentions: overviewById.get(row.id)?.unread_mentions ?? 0,
      lastMessage: toLastMessage(overviewById.get(row.id), userId),
      updatedAt: row.updated_at,
      settings: settingsById.get(row.id) ?? EMPTY_SETTINGS,
      theme: themesById.get(row.id) ?? null,
    };
  });

  return { ok: true, data };
}

function toLastMessage(
  row: OverviewRow | undefined,
  userId: string,
): ConversationLastMessage | null {
  if (!row?.last_message_id || !row.last_message_at) {
    return null;
  }

  return {
    id: row.last_message_id,
    text: previewText(row),
    senderId: row.last_message_sender_id ?? "",
    isMine: row.last_message_sender_id === userId,
    createdAt: row.last_message_at,
  };
}
