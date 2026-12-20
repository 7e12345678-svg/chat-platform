import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { FILE_BUCKET, IMAGE_BUCKET } from "@/lib/chat/message-api";
import { isCompanionChat } from "@/lib/companion/shared";
import { AVATAR_BUCKET, getAvatarPathFromUrl } from "@/lib/profiles/avatar";

/* ============================================================
 * ACCOUNT: password check, password rule, account deletion
 * ============================================================ */

export const NewPasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password must be at most 72 characters");

/* ---------------- sign-in methods ---------------- */

type SignInUser = {
  email?: string | null;
  last_sign_in_at?: string | null;
  identities?: { provider: string }[] | null;
};

/**
 * Has a password (signed up with email). Google, Apple and phone
 * accounts don't. Unknown identities: assume a password, as before.
 */
export function hasPassword(user: SignInUser): boolean {
  const identities = user.identities ?? [];

  if (identities.length === 0) {
    return Boolean(user.email);
  }

  return identities.some((identity) => identity.provider === "email");
}

/** "email" | "google" | "apple" | "phone", once each. */
export function signInMethods(user: SignInUser): string[] {
  const methods = (user.identities ?? []).map((identity) => identity.provider);
  return [...new Set(methods.length > 0 ? methods : user.email ? ["email"] : [])];
}

/** Without a password to confirm with, deleting needs a sign-in this recent. */
export const RECENT_SIGN_IN_MS = 10 * 60_000;

export function signedInRecently(user: SignInUser, now: number = Date.now()): boolean {
  const at = user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : Number.NaN;
  return Number.isFinite(at) && now - at < RECENT_SIGN_IN_MS;
}

/**
 * True if `password` is the user's current password. Uses a
 * throw-away client (no cookies) and ends that extra session.
 */
export async function verifyPassword(email: string, password: string): Promise<boolean> {
  const verifier = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const { data, error } = await verifier.auth.signInWithPassword({ email, password });

  if (error || !data.session) {
    return false;
  }

  await verifier.auth.signOut({ scope: "local" }).catch(() => undefined);
  return true;
}

const REMOVE_BATCH = 100;

async function removeObjects(supabase: SupabaseClient, bucket: string, paths: string[]) {
  for (let index = 0; index < paths.length; index += REMOVE_BATCH) {
    const { error } = await supabase.storage
      .from(bucket)
      .remove(paths.slice(index, index + REMOVE_BATCH));

    if (error) {
      console.error(`Failed to remove ${bucket} objects:`, error);
    }
  }
}

/**
 * Remove a user's data before the auth user is deleted:
 * - leaves every conversation (groups get a new owner, empty
 *   groups and the chat with the AI are deleted)
 * - clears the content of their messages and deletes their
 *   uploaded files
 * - deletes their profile photo
 * Rows that reference profiles (friends, blocks, push
 * subscriptions, votes, …) are removed by ON DELETE CASCADE
 * when the auth user goes.
 */
export async function deleteAccountData(supabase: SupabaseClient, userId: string) {
  /* ---------- 1. conversations ---------- */

  const { data: memberships, error: membershipError } = await supabase
    .from("conversation_members")
    .select("conversation_id, role")
    .eq("user_id", userId);

  if (membershipError) {
    throw new Error(`Failed to load memberships: ${membershipError.message}`);
  }

  for (const membership of (memberships ?? []) as { conversation_id: string; role: string | null }[]) {
    const conversationId = membership.conversation_id;

    await supabase
      .from("conversation_members")
      .delete()
      .eq("conversation_id", conversationId)
      .eq("user_id", userId);

    const { data: conversation } = await supabase
      .from("conversations")
      .select("kind, direct_key")
      .eq("id", conversationId)
      .maybeSingle();

    if (isCompanionChat(conversation?.direct_key)) {
      await supabase.from("conversations").delete().eq("id", conversationId);
      continue;
    }

    if (conversation?.kind !== "group") {
      continue;
    }

    const { data: remaining } = await supabase
      .from("conversation_members")
      .select("user_id, role, joined_at")
      .eq("conversation_id", conversationId)
      .order("joined_at", { ascending: true });

    const rest = (remaining ?? []) as { user_id: string; role: string | null }[];

    if (rest.length === 0) {
      await supabase.from("conversations").delete().eq("id", conversationId);
    } else if (!rest.some((member) => member.role === "owner")) {
      await supabase
        .from("conversation_members")
        .update({ role: "owner" })
        .eq("conversation_id", conversationId)
        .eq("user_id", rest[0].user_id);
    }
  }

  /* ---------- 2. messages + uploads ---------- */

  const { data: uploads } = await supabase
    .from("messages")
    .select("image_url, file_path")
    .eq("sender_id", userId);

  const rows = (uploads ?? []) as { image_url: string | null; file_path: string | null }[];

  await removeObjects(
    supabase,
    IMAGE_BUCKET,
    rows.map((row) => row.image_url).filter((path): path is string => Boolean(path)),
  );
  await removeObjects(
    supabase,
    FILE_BUCKET,
    rows.map((row) => row.file_path).filter((path): path is string => Boolean(path)),
  );

  const { error: messagesError } = await supabase
    .from("messages")
    .update({
      deleted_at: new Date().toISOString(),
      content: null,
      image_url: null,
      file_path: null,
      file_name: null,
      file_size: null,
      file_type: null,
      voice_duration_ms: null,
      sticker: null,
      gif_url: null,
      location: null,
      mentions: [],
      pinned_at: null,
      pinned_by: null,
    })
    .eq("sender_id", userId)
    .is("deleted_at", null);

  if (messagesError) {
    throw new Error(`Failed to clear messages: ${messagesError.message}`);
  }

  /* ---------- 3. story photos (rows go with the user) ---------- */

  const { data: stories } = await supabase
    .from("stories")
    .select("image_path")
    .eq("user_id", userId);

  await removeObjects(
    supabase,
    "stories",
    ((stories ?? []) as { image_path: string | null }[])
      .map((row) => row.image_path)
      .filter((path): path is string => Boolean(path)),
  );

  /* ---------- 4. profile photo ---------- */

  const { data: profile } = await supabase
    .from("profiles")
    .select("avatar_url")
    .eq("id", userId)
    .maybeSingle();

  const avatarPath = getAvatarPathFromUrl(profile?.avatar_url ?? null);

  if (avatarPath?.startsWith(`${userId}/`)) {
    await removeObjects(supabase, AVATAR_BUCKET, [avatarPath]);
  }
}
