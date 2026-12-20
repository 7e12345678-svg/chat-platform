import type { SupabaseClient } from "@supabase/supabase-js";

import { createActivity, resolveMentionedUserIds } from "@/lib/activity";
import { canViewPost, POST_SELECT, type PostRow } from "@/lib/posts";

/* ============================================================
 * PUBLISHING
 *
 * Telling @mentioned people about a post, now or (for scheduled
 * posts) once its time has come.
 * ============================================================ */

/** Tell people @mentioned in the caption (if they can see it). */
export async function notifyPostMentions(supabase: SupabaseClient, row: PostRow): Promise<void> {
  if (!row.caption) return;

  const mentioned = await resolveMentionedUserIds(supabase, row.caption, row.user_id);
  const allowed: string[] = [];

  for (const id of mentioned) {
    if (await canViewPost(supabase, id, row)) allowed.push(id);
  }

  await createActivity(supabase, {
    recipientIds: allowed,
    actorId: row.user_id,
    kind: "mention",
    postId: row.id,
    text: row.caption,
  });
}

const DUE_BATCH = 20;
const MIN_INTERVAL_MS = 30_000;
let lastRun = 0;

/** Test helper: pretend the last check was at `at` (0: never). */
export function resetDuePostsTimer(at = 0) {
  lastRun = at;
}

/**
 * Scheduled posts whose time has come: send their mention
 * notifications once. Called by busy endpoints (activity polling,
 * feeds), at most every 30 s per server instance. Each post is
 * claimed by flipping notify_pending, so two servers never both
 * send it.
 */
export async function notifyDuePosts(supabase: SupabaseClient, now = Date.now()): Promise<number> {
  if (now - lastRun < MIN_INTERVAL_MS) {
    return 0;
  }

  lastRun = now;

  const { data: due, error } = await supabase
    .from("posts")
    .select("id")
    .eq("notify_pending", true)
    .eq("is_draft", false)
    .lte("created_at", new Date(now).toISOString())
    .order("created_at", { ascending: true })
    .limit(DUE_BATCH);

  if (error) {
    console.error("Failed to load due posts:", error);
    return 0;
  }

  const ids = ((due ?? []) as { id: string }[]).map((row) => row.id);

  if (ids.length === 0) {
    return 0;
  }

  // Claim: only rows still pending are flipped and returned.
  const { data: claimed, error: claimError } = await supabase
    .from("posts")
    .update({ notify_pending: false })
    .in("id", ids)
    .eq("notify_pending", true)
    .select(POST_SELECT);

  if (claimError) {
    console.error("Failed to claim due posts:", claimError);
    return 0;
  }

  const rows = (claimed ?? []) as PostRow[];

  for (const row of rows) {
    await notifyPostMentions(supabase, row);
  }

  return rows.length;
}
