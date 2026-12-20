import { t } from "@/lib/i18n";
import type { ApiPost, PostReaction } from "@/lib/posts-shared";
import { apiRequest } from "@/lib/posts-client";

/* ============================================================
 * Post actions shared by the feed cards and the reels player.
 * Each one updates the screen first, then puts it back if the
 * server says no.
 * ============================================================ */

type Update = (post: ApiPost) => void;
type Fail = (message: string) => void;

/** Optimistic reaction change (null = take it back). */
export function withReaction(post: ApiPost, reaction: PostReaction | null): ApiPost {
  const counts = new Map(post.reactions.map((item) => [item.emoji, item.count]));

  if (post.myReaction) counts.set(post.myReaction, (counts.get(post.myReaction) ?? 1) - 1);
  if (reaction) counts.set(reaction, (counts.get(reaction) ?? 0) + 1);

  return {
    ...post,
    myReaction: reaction,
    likedByMe: reaction !== null,
    likeCount: Math.max(0, post.likeCount + (reaction ? 1 : 0) - (post.myReaction ? 1 : 0)),
    reactions: [...counts.entries()]
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([emoji, count]) => ({ emoji, count })),
  };
}

export async function reactToPost(post: ApiPost, reaction: PostReaction | null, onChange: Update, onError: Fail) {
  if (reaction === post.myReaction) return;

  onChange(withReaction(post, reaction));

  const result = await apiRequest<{ likeCount: number; reactions: ApiPost["reactions"] }>(
    `/api/posts/${post.id}/like`,
    { method: "POST", body: JSON.stringify({ reaction }) },
    "Failed to save the like",
  );

  if (result.ok) {
    onChange({
      ...post,
      myReaction: reaction,
      likedByMe: reaction !== null,
      likeCount: result.data.likeCount,
      reactions: result.data.reactions,
    });
  } else {
    onChange(post);
    onError(result.message);
  }
}

export async function toggleSaved(post: ApiPost, onChange: Update, onError: Fail, onToast?: (text: string) => void) {
  const saved = !post.saved;
  onChange({ ...post, saved });

  const result = await apiRequest(`/api/posts/${post.id}/save`, { method: "POST", body: JSON.stringify({ saved }) }, "Could not save the post");

  if (!result.ok) {
    onChange(post);
    onError(result.message);
  } else {
    onToast?.(saved ? t("Saved") : t("Removed from saved"));
  }
}

const viewed = new Set<string>();

/** Count a video view once per post per page load (not my own). */
export function recordView(post: ApiPost) {
  if (post.isMine || viewed.has(post.id)) return;

  viewed.add(post.id);
  void apiRequest(`/api/posts/${post.id}/view`, { method: "POST" });
}
