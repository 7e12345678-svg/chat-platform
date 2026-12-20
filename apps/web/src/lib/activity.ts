import type { SupabaseClient } from "@supabase/supabase-js";

import { getBlockedUserIds } from "@/lib/chat/blocks";
import { extractMentionUsernames } from "@/lib/chat/mentions";
import { POST_BUCKET, type ActivityKind, type ApiActivity } from "@/lib/posts-shared";
import { mapProfileRow, PROFILE_SELECT, type ProfileRow } from "@/lib/profiles/profile";
import { schedulePush, sendPushToUsers } from "@/lib/push";

/* ============================================================
 * ACTIVITY NOTIFICATIONS
 *
 * "Dara reacted ❤️ to your post", comments, replies, @mentions
 * and new followers. Saved for the Notifications panel and sent
 * as a web push. Never to yourself or across a block.
 * ============================================================ */

export const ACTIVITY_LIMIT = 50;

export interface ActivityInput {
  recipientIds: string[];
  actorId: string;
  kind: ActivityKind;
  postId?: string | null;
  commentId?: string | null;
  reaction?: string | null;
  /** Comment or caption text, for the push body. */
  text?: string | null;
}

function shorten(text: string | null | undefined, max = 80): string {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Push text, e.g. "reacted ❤️ to your post". */
export function describeActivity(kind: ActivityKind, reaction?: string | null, text?: string | null): string {
  const quote = shorten(text);

  switch (kind) {
    case "post_reaction":
      return `reacted ${reaction ?? "❤️"} to your post`;
    case "post_comment":
      return quote ? `commented: ${quote}` : "commented on your post";
    case "comment_reply":
      return quote ? `replied: ${quote}` : "replied to your comment";
    case "mention":
      return quote ? `mentioned you: ${quote}` : "mentioned you";
    case "follow":
      return "started following you";
  }
}

/** Save the notifications and push them (after the response). */
export async function createActivity(supabase: SupabaseClient, input: ActivityInput): Promise<void> {
  const blocked = await getBlockedUserIds(supabase, input.actorId);
  const recipients = [...new Set(input.recipientIds)].filter((id) => id !== input.actorId && !blocked.has(id));

  if (recipients.length === 0) {
    return;
  }

  // One reaction / follow notice per person: replace the old one.
  if (input.kind === "post_reaction" || input.kind === "follow") {
    let old = supabase
      .from("activity_notifications")
      .delete()
      .eq("actor_id", input.actorId)
      .eq("kind", input.kind)
      .in("user_id", recipients);

    if (input.postId) {
      old = old.eq("post_id", input.postId);
    }

    await old;
  }

  const { error } = await supabase.from("activity_notifications").insert(
    recipients.map((userId) => ({
      user_id: userId,
      actor_id: input.actorId,
      kind: input.kind,
      post_id: input.postId ?? null,
      comment_id: input.commentId ?? null,
      reaction: input.reaction ?? null,
    })),
  );

  if (error) {
    console.error("Failed to save activity:", error);
    return;
  }

  schedulePush(async () => {
    const { data } = await supabase.from("profiles").select("display_name").eq("id", input.actorId).maybeSingle();
    const name = (data as { display_name?: string } | null)?.display_name || "Someone";

    await sendPushToUsers(supabase, recipients, {
      kind: "activity",
      title: name,
      body: describeActivity(input.kind, input.reaction, input.text),
      tag: input.postId ? `post-${input.postId}` : `follow-${input.actorId}`,
      url: input.postId ? `/?post=${input.postId}` : `/?profile=${input.actorId}`,
    });
  });
}

/** Take back a notice (un-react, unfollow). */
export async function removeActivity(
  supabase: SupabaseClient,
  filter: { recipientId: string; actorId: string; kind: ActivityKind; postId?: string },
): Promise<void> {
  let query = supabase
    .from("activity_notifications")
    .delete()
    .eq("user_id", filter.recipientId)
    .eq("actor_id", filter.actorId)
    .eq("kind", filter.kind);

  if (filter.postId) {
    query = query.eq("post_id", filter.postId);
  }

  const { error } = await query;

  if (error) {
    console.error("Failed to remove activity:", error);
  }
}

/** Ids of @mentioned users (existing accounts), except `exceptId`. */
export async function resolveMentionedUserIds(
  supabase: SupabaseClient,
  text: string,
  exceptId: string,
): Promise<string[]> {
  const usernames = extractMentionUsernames(text);

  if (usernames.length === 0) {
    return [];
  }

  const { data, error } = await supabase.from("profiles").select("id").in("username", usernames);

  if (error) {
    console.error("Failed to resolve mentions:", error);
    return [];
  }

  return ((data ?? []) as { id: string }[]).map((row) => row.id).filter((id) => id !== exceptId);
}

interface ActivityRow {
  id: string;
  actor_id: string;
  kind: ActivityKind;
  post_id: string | null;
  comment_id: string | null;
  reaction: string | null;
  created_at: string;
  read_at: string | null;
}

/** My latest notifications, newest first, and how many are unread. */
export async function loadActivity(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ items: ApiActivity[]; unreadCount: number }> {
  const [{ data, error }, blocked] = await Promise.all([
    supabase
      .from("activity_notifications")
      .select("id, actor_id, kind, post_id, comment_id, reaction, created_at, read_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(ACTIVITY_LIMIT),
    getBlockedUserIds(supabase, userId),
  ]);

  if (error) {
    throw new Error(`Failed to load activity: ${error.message}`);
  }

  const rows = ((data ?? []) as ActivityRow[]).filter((row) => !blocked.has(row.actor_id));

  if (rows.length === 0) {
    return { items: [], unreadCount: 0 };
  }

  const postIds = [...new Set(rows.map((row) => row.post_id).filter((id): id is string => Boolean(id)))];
  const commentIds = [...new Set(rows.map((row) => row.comment_id).filter((id): id is string => Boolean(id)))];

  const [profiles, posts, comments] = await Promise.all([
    supabase.from("profiles").select(PROFILE_SELECT).in("id", [...new Set(rows.map((row) => row.actor_id))]),
    postIds.length > 0
      ? supabase.from("posts").select("id, caption, media").in("id", postIds)
      : Promise.resolve({ data: [], error: null }),
    commentIds.length > 0
      ? supabase.from("post_comments").select("id, content").in("id", commentIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const actors = new Map(((profiles.data ?? []) as ProfileRow[]).map((row) => [row.id, mapProfileRow(row)]));
  const postRows = (posts.data ?? []) as { id: string; caption: string | null; media: { kind: string; path: string; poster?: string }[] | null }[];
  const postById = new Map(postRows.map((row) => [row.id, row]));
  const commentById = new Map(
    ((comments.data ?? []) as { id: string; content: string }[]).map((row) => [row.id, row.content]),
  );

  // First photo (or video poster) of each post, signed.
  const thumbPaths = new Map<string, string>();

  for (const post of postRows) {
    const first = (post.media ?? [])[0];
    const path = first ? (first.kind === "video" ? first.poster : first.path) : undefined;
    if (path) thumbPaths.set(post.id, path);
  }

  const signed = new Map<string, string>();

  if (thumbPaths.size > 0) {
    const { data: urls } = await supabase.storage
      .from(POST_BUCKET)
      .createSignedUrls([...new Set(thumbPaths.values())], 60 * 60);

    for (const item of urls ?? []) {
      if (item.path && item.signedUrl) signed.set(item.path, item.signedUrl);
    }
  }

  const items: ApiActivity[] = [];

  for (const row of rows) {
    const actor = actors.get(row.actor_id);

    // Posts and comments that are gone take their notices with them
    // (ON DELETE CASCADE), so only missing actors are skipped here.
    if (!actor) continue;

    const post = row.post_id ? postById.get(row.post_id) : undefined;
    const thumb = row.post_id ? thumbPaths.get(row.post_id) : undefined;

    items.push({
      id: row.id,
      kind: row.kind,
      actor,
      postId: row.post_id,
      commentId: row.comment_id,
      reaction: row.reaction,
      thumbnailUrl: thumb ? (signed.get(thumb) ?? null) : null,
      preview: shorten(row.comment_id ? commentById.get(row.comment_id) : post?.caption) || null,
      createdAt: row.created_at,
      read: Boolean(row.read_at),
    });
  }

  return { items, unreadCount: items.filter((item) => !item.read).length };
}
