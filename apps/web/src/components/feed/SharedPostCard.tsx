"use client";

import { useEffect, useState } from "react";
import { Clapperboard, Lock, Play } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { t } from "@/lib/i18n";
import type { ApiPost } from "@/lib/posts-shared";
import { apiRequest } from "@/lib/posts-client";
import { getInitial } from "@/lib/profiles/profile";

/* One request per post per page load, shared by all messages. */
const cache = new Map<string, Promise<ApiPost | null>>();

function loadPost(postId: string): Promise<ApiPost | null> {
  let pending = cache.get(postId);

  if (!pending) {
    pending = apiRequest<ApiPost>(`/api/posts/${encodeURIComponent(postId)}`, {}, "Failed to load the post").then((result) => {
      // Network trouble: try again next time. Missing / hidden: remember.
      if (!result.ok && result.status !== 404) cache.delete(postId);
      return result.ok ? result.data : null;
    });
    cache.set(postId, pending);
  }

  return pending;
}

/** Test helper. */
export function clearSharedPostCache() {
  cache.clear();
}

/**
 * A post shared into a chat: author, first photo (or video
 * poster) and caption. Tapping it opens the post in the feed.
 * People who can't see the post get a short note instead.
 */
export function SharedPostCard({
  postId,
  isMine,
  onOpen,
}: {
  postId: string;
  isMine: boolean;
  onOpen?: (postId: string) => void;
}) {
  const [state, setState] = useState<{ id: string; post: ApiPost | null } | null>(null);

  useEffect(() => {
    let active = true;

    void loadPost(postId).then((post) => {
      if (active) setState({ id: postId, post });
    });

    return () => {
      active = false;
    };
  }, [postId]);

  const loaded = state?.id === postId ? state : null;
  const frame = [
    "mt-2 block w-64 max-w-full overflow-hidden rounded-xl border text-left",
    isMine ? "border-white/25 bg-black/15" : "border-(--border) bg-(--background)",
  ].join(" ");

  if (!loaded) {
    return <div aria-label={t("Loading")} className={`${frame} h-24 animate-pulse`} />;
  }

  const post = loaded.post;

  if (!post) {
    return (
      <div className={`${frame} flex items-center gap-1.5 px-3 py-2.5 text-xs ${isMine ? "text-white/80" : "text-(--text-secondary)"}`}>
        <Lock aria-hidden="true" size={14} /> {t("This post isn't available anymore")}
      </div>
    );
  }

  const first = post.media[0];
  const thumb = first ? (first.kind === "image" ? first.url : (first.posterUrl ?? null)) : null;

  return (
    <button
      type="button"
      onClick={() => onOpen?.(post.id)}
      aria-label={t("Open {name}'s post", { name: post.author.displayName })}
      className={`${frame} transition hover:brightness-110`}
    >
      <span className="flex items-center gap-2 px-3 py-2">
        <Avatar src={post.author.avatarUrl ?? undefined} fallback={getInitial(post.author.displayName)} size="sm" />
        <span className={`truncate text-xs font-semibold ${isMine ? "text-white" : "text-(--text-primary)"}`}>
          {post.author.displayName}
        </span>
        {post.isReel && <span className="ml-auto"><Clapperboard aria-hidden="true" size={14} /></span>}
      </span>

      {first && (
        <span className="relative block aspect-square w-full bg-black">
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full items-center justify-center text-white/70"><Play aria-hidden="true" size={32} fill="currentColor" /></span>
          )}
          {first.kind === "video" && thumb && (
            <span className="absolute inset-0 flex items-center justify-center text-white drop-shadow"><Play aria-hidden="true" size={32} fill="currentColor" /></span>
          )}
          {post.media.length > 1 && (
            <span className="absolute right-2 top-2 rounded bg-black/60 px-1.5 text-xs text-white">1/{post.media.length}</span>
          )}
        </span>
      )}

      {post.caption && (
        <span className={`line-clamp-3 px-3 py-2 text-xs ${isMine ? "text-white/90" : "text-(--text-secondary)"}`}>
          {post.caption}
        </span>
      )}
    </button>
  );
}
