import type { SupabaseClient } from "@supabase/supabase-js";

import { getDirectKey, getInitial } from "@/lib/profiles/profile";

const UNIQUE_VIOLATION = "23505";

/**
 * The 1:1 conversation of two users, created if needed, with
 * both as members. Callers check blocks / privacy first.
 * Returns the conversation id, or null on a database error.
 */
export async function ensureDirectConversation(
  supabase: SupabaseClient,
  userId: string,
  otherUserId: string,
  otherDisplayName: string,
): Promise<string | null> {
  const directKey = getDirectKey(userId, otherUserId);

  const findExisting = () =>
    supabase.from("conversations").select("id").eq("direct_key", directKey).maybeSingle();

  const { data: existing, error: existingError } = await findExisting();

  if (existingError) {
    console.error("Failed to look up conversation:", existingError);
    return null;
  }

  let conversationId = (existing?.id as string | undefined) ?? null;

  if (!conversationId) {
    const newId = crypto.randomUUID();

    const { error: insertError } = await supabase.from("conversations").insert({
      id: newId,
      name: otherDisplayName,
      fallback: getInitial(otherDisplayName),
      online: false,
      kind: "direct",
      direct_key: directKey,
    });

    if (insertError?.code === UNIQUE_VIOLATION) {
      const { data: raced } = await findExisting();
      conversationId = (raced?.id as string | undefined) ?? null;
    } else if (insertError) {
      console.error("Failed to create conversation:", insertError);
      return null;
    } else {
      conversationId = newId;
    }
  }

  if (!conversationId) {
    return null;
  }

  const { error: membersError } = await supabase.from("conversation_members").upsert(
    [
      { conversation_id: conversationId, user_id: userId },
      { conversation_id: conversationId, user_id: otherUserId },
    ],
    { onConflict: "conversation_id,user_id", ignoreDuplicates: true },
  );

  if (membersError) {
    console.error("Failed to add conversation members:", membersError);
    return null;
  }

  return conversationId;
}
