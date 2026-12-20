"use client";

import { useState } from "react";

import { t } from "@/lib/i18n";
import type { ApiPost } from "@/lib/posts-shared";
import { formatCount, formatScheduled } from "@/lib/posts-client";
import type { Profile } from "@/lib/profiles/profile";

import { PostCard } from "./PostCard";
import { useInView, usePostPages } from "./usePostPages";

export interface PostGridPaneProps {
  me: Profile | null;
  /** /api/posts query. Give the pane a matching `key`. */
  query: string;
  emptyText: string;
  onOpenProfile: (idOrUsername: string) => void;
  onOpenTag: (tag: string) => void;
  onReport: (post: ApiPost) => void;
  onToast: (message: string) => void;
  /** A post I just shared that belongs here. */
  created?: ApiPost | null;
}

/** Square tiles of posts; a tile opens the post with comments. */
export function PostGridPane({
  me,
  query,
  emptyText,
  onOpenProfile,
  onOpenTag,
  onReport,
  onToast,
  created = null,
}: PostGridPaneProps) {
  const pages = usePostPages(query);
  const [openId, setOpenId] = useState<string | null>(null);
  const [seenCreated, setSeenCreated] = useState(created);
  const sentinel = useInView<HTMLDivElement>(pages.loadMore, pages.hasMore);

  if (created && created !== seenCreated) {
    setSeenCreated(created);
    pages.prepend(created);
  }

  const open = pages.posts.find((post) => post.id === openId) ?? null;

  if (pages.loading) {
    return (
      <div className="flex justify-center py-10">
        <div aria-label={t("Loading")} className="h-7 w-7 animate-spin rounded-full border-2 border-(--border) border-t-(--primary)" />
      </div>
    );
  }

  if (pages.posts.length === 0) {
    return (
      <div className="space-y-3 py-10 text-center">
        <p className="text-4xl">📷</p>
        <p className="text-sm text-(--text-secondary)">{pages.failed ? t("Failed to load posts") : emptyText}</p>
        {pages.failed && (
          <button type="button" onClick={pages.retry} className="rounded-lg bg-(--surface-hover) px-4 py-2 text-sm text-(--text-primary)">
            {t("Try again")}
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      <ul className="grid grid-cols-3 gap-1" aria-label={t("Posts")}>
        {pages.posts.map((post) => {
          const first = post.media[0];
          const still = first?.kind === "video" ? first.posterUrl : first?.url;

          return (
            <li key={post.id}>
              <button
                type="button"
                onClick={() => setOpenId(post.id)}
                aria-label={t("Open post")}
                className="group relative block aspect-square w-full overflow-hidden rounded-md bg-(--surface-hover)"
              >
                {first?.url ? (
                  still ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={still} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <video src={first.url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                  )
                ) : (
                  <span className="line-clamp-5 p-2 text-left text-xs text-(--text-primary)">{post.caption}</span>
                )}
                <span className="absolute right-1.5 top-1.5 flex gap-1 text-xs text-white drop-shadow">
                  {post.isReel ? (
                    <span aria-label={t("Reel")}>🎬</span>
                  ) : (
                    first?.kind === "video" && <span aria-label={t("Video")}>▶</span>
                  )}
                  {post.media.length > 1 && <span aria-label={t("Several photos")}>❐</span>}
                </span>
                {(post.isDraft || post.scheduledFor) && (
                  <span className="absolute bottom-1.5 left-1.5 rounded bg-black/70 px-1.5 text-[11px] font-medium text-white">
                    {post.isDraft ? `📝 ${t("Draft")}` : `🕒 ${formatScheduled(post.scheduledFor!)}`}
                  </span>
                )}
                {post.isReel && post.viewCount > 0 && !post.scheduledFor && (
                  <span className="absolute bottom-1.5 left-1.5 text-xs font-semibold text-white drop-shadow">▶ {formatCount(post.viewCount)}</span>
                )}
                <span className="absolute inset-0 flex items-center justify-center gap-3 bg-black/40 text-sm font-semibold text-white opacity-0 transition group-hover:opacity-100">
                  <span>❤️ {formatCount(post.likeCount)}</span>
                  <span>💬 {formatCount(post.commentCount)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {pages.hasMore && <div ref={sentinel} aria-hidden="true" className="h-10" />}

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:items-center"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpenId(null);
          }}
        >
          <div role="dialog" aria-modal="true" aria-label={t("Post")} className="relative w-full max-w-xl">
            <button
              type="button"
              onClick={() => setOpenId(null)}
              aria-label={t("Close")}
              className="absolute -top-2 right-0 z-10 -translate-y-full rounded-full bg-black/60 px-3 py-1 text-sm text-white"
            >
              ✕
            </button>
            <PostCard
              post={open}
              me={me}
              showComments
              onChange={pages.update}
              onDeleted={(postId) => {
                pages.remove(postId);
                setOpenId(null);
                onToast(t("Post deleted"));
              }}
              onReport={onReport}
              onOpenProfile={(id) => {
                setOpenId(null);
                onOpenProfile(id);
              }}
              onOpenTag={(tag) => {
                setOpenId(null);
                onOpenTag(tag);
              }}
              onError={onToast}
              onToast={onToast}
            />
          </div>
        </div>
      )}
    </>
  );
}
