import type { SupabaseClient } from "@supabase/supabase-js";

/* ============================================================
 * @MENTIONS
 *
 * Usernames are 3–20 characters of a-z, 0-9 and _. A mention
 * starts at the beginning of the text or after a character
 * that cannot be part of a username (so emails don't count).
 * ============================================================ */

const MENTION_PATTERN = /(^|[^a-z0-9_@.])@([a-z0-9_]{3,20})(?![a-z0-9_])/gi;
const MAX_MENTIONS = 20;

/** Lower-case usernames mentioned in the text (unique). */
export function extractMentionUsernames(text: string): string[] {
  const usernames = new Set<string>();

  for (const match of text.matchAll(MENTION_PATTERN)) {
    usernames.add(match[2].toLowerCase());

    if (usernames.size >= MAX_MENTIONS) {
      break;
    }
  }

  return [...usernames];
}

/** Split text into plain parts and @mention parts, for display. */
export function splitMentions(
  text: string,
): { text: string; username?: string }[] {
  const parts: { text: string; username?: string }[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(MENTION_PATTERN)) {
    const start = (match.index ?? 0) + match[1].length;

    if (start > lastIndex) {
      parts.push({ text: text.slice(lastIndex, start) });
    }

    parts.push({ text: `@${match[2]}`, username: match[2].toLowerCase() });
    lastIndex = start + match[2].length + 1;
  }

  if (lastIndex < text.length) {
    parts.push({ text: text.slice(lastIndex) });
  }

  return parts;
}

/**
 * Ids of conversation members mentioned in `text`, except the
 * sender. Unknown usernames and non-members are ignored.
 */
export async function resolveMentions(
  supabase: SupabaseClient,
  conversationId: string,
  text: string,
  senderId: string,
): Promise<string[]> {
  const usernames = extractMentionUsernames(text);

  if (usernames.length === 0) {
    return [];
  }

  const { data: profiles, error } = await supabase
    .from("profiles")
    .select("id")
    .in("username", usernames);

  if (error) {
    console.error("Failed to resolve mentions:", error);
    return [];
  }

  const candidateIds = ((profiles ?? []) as { id: string }[])
    .map((profile) => profile.id)
    .filter((id) => id !== senderId);

  if (candidateIds.length === 0) {
    return [];
  }

  const { data: members, error: membersError } = await supabase
    .from("conversation_members")
    .select("user_id")
    .eq("conversation_id", conversationId)
    .in("user_id", candidateIds);

  if (membersError) {
    console.error("Failed to check mentioned members:", membersError);
    return [];
  }

  return ((members ?? []) as { user_id: string }[]).map((row) => row.user_id);
}
