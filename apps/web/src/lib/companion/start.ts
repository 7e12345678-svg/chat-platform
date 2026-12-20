import type { SupabaseClient } from "@supabase/supabase-js";

import { ensureDirectConversation } from "@/lib/chat/direct";
import { COMPANION_AVATAR, COMPANION_ID, COMPANION_NAME, COMPANION_USERNAME } from "@/lib/companion/shared";
import { GREETING, type Language } from "@/lib/companion/texts";

/* ============================================================
 * «មិត្ត AI»: STARTING A CHAT (server only)
 * ============================================================ */

/** .invalid can't receive mail, and there is no password: nobody can sign in. */
const EMAIL = "mitt-ai@companion.invalid";
const BIO = "AI · មិនមែនមនុស្ស · not a person";

/** The AI's account, made the first time anyone starts a chat. */
async function ensureAccount(supabase: SupabaseClient): Promise<boolean> {
  const load = async () => {
    const { data } = await supabase.from("profiles").select("id, avatar_url").eq("id", COMPANION_ID).maybeSingle();
    return data as { id: string; avatar_url: string | null } | null;
  };

  let profile = await load();

  if (!profile) {
    const { error } = await supabase.auth.admin.createUser({
      id: COMPANION_ID,
      email: EMAIL,
      email_confirm: true,
      user_metadata: { username: COMPANION_USERNAME, display_name: COMPANION_NAME },
    });

    profile = await load();

    // With an error but a profile, somebody else started at the same moment.
    if (!profile) {
      console.error("Could not create the AI's account:", error);
      return false;
    }
  }

  if (profile.avatar_url !== COMPANION_AVATAR) {
    const { error } = await supabase
      .from("profiles")
      .update({ display_name: COMPANION_NAME, avatar_url: COMPANION_AVATAR, bio: BIO })
      .eq("id", COMPANION_ID);

    if (error) {
      console.error("Could not fill in the AI's profile:", error);
    }
  }

  return true;
}

/**
 * Someone's chat with the AI, created if needed, with a greeting
 * in it. Returns the conversation id, or null on an error.
 * The chat existing means: this person said they are 18 or older.
 */
export async function startCompanionChat(
  supabase: SupabaseClient,
  userId: string,
  language: Language,
): Promise<string | null> {
  if (!(await ensureAccount(supabase))) {
    return null;
  }

  const conversationId = await ensureDirectConversation(supabase, userId, COMPANION_ID, COMPANION_NAME);

  if (!conversationId) {
    return null;
  }

  const { data: anyMessage } = await supabase
    .from("messages")
    .select("id")
    .eq("conversation_id", conversationId)
    .limit(1)
    .maybeSingle();

  if (!anyMessage) {
    const { error } = await supabase
      .from("messages")
      .insert({ conversation_id: conversationId, sender_id: COMPANION_ID, content: GREETING[language], status: "sent" });

    if (error) {
      console.error("Could not save the AI's greeting:", error);
    }
  }

  return conversationId;
}
