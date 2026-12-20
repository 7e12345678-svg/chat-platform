"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, Clapperboard, Ellipsis, Flag, MessageCircle, Play, Plus, Send, Trash2, Volume2, VolumeX, X } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { t } from "@/lib/i18n";
import type { ApiPost } from "@/lib/posts-shared";
import { apiRequest, formatCount, formatViews } from "@/lib/posts-client";
import { getInitial, type Profile } from "@/lib/profiles/profile";

import { useSharePost } from "./FeedContext";
import { reactToPost, recordView, toggleSaved } from "./postActions";
import { PostComments } from "./PostComments";
import { ReactionButton } from "./ReactionButton";
import { RichText } from "./RichText";
import { useInView, usePostPages } from "./usePostPages";

export interface ReelsViewProps {
  me: Profile | null;
  /** /api/posts query, e.g. "feed=reels" or "userId=…&reels=1". */
  query: string;
  onOpenProfile: (idOrUsername: string) => void;
  onOpenTag: (tag: string) => void;
  onReport: (post: ApiPost) => void;
  onToast: (message: string) => void;
  onCreateReel?: () => void;
}

/** Full-height reels, one per screen; the one in view plays. */
export function ReelsView({ me, query, onOpenProfile, onOpenTag, onReport, onToast, onCreateReel }: ReelsViewProps) {
  const pages = usePostPages(query);
  const [muted, setMuted] = useState(true);
  const sentinel = useInView<HTMLDivElement>(pages.loadMore, pages.hasMore);

  if (pages.loading) {
    return (
      <div className="flex h-full items-center justify-center bg-black">
        <div aria-label={t("Loading")} className="h-8 w-8 animate-spin rounded-full border-2 border-white/30 border-t-white" />
      </div>
    );
  }

  if (pages.posts.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-black px-6 text-center text-white">
        <Clapperboard aria-hidden="true" size={48} className="text-white/70" />
        <p className="text-sm font-medium">{pages.failed ? t("Failed to load posts") : t("No reels yet")}</p>
        {pages.failed ? (
          <button type="button" onClick={pages.retry} className="rounded-lg bg-white/15 px-4 py-2 text-sm">
            {t("Try again")}
          </button>
        ) : (
          onCreateReel && (
            <button type="button" onClick={onCreateReel} className="inline-flex items-center gap-2 rounded-lg bg-(--primary) px-4 py-2 text-sm font-medium">
              <Plus aria-hidden="true" size={16} /> {t("Create reel")}
            </button>
          )
        )}
      </div>
    );
  }

  return (
    <div className="h-full snap-y snap-mandatory overflow-y-scroll bg-black" aria-label={t("Reels")}>
      {pages.posts.map((post) => (
        <ReelItem
          key={post.id}
          post={post}
          me={me}
          muted={muted}
          onToggleMute={() => setMuted((value) => !value)}
          onChange={pages.update}
          onDeleted={(postId) => {
            pages.remove(postId);
            onToast(t("Post deleted"));
          }}
          onOpenProfile={onOpenProfile}
          onOpenTag={onOpenTag}
          onReport={onReport}
          onToast={onToast}
        />
      ))}
      {pages.hasMore && <div ref={sentinel} className="h-10" aria-hidden="true" />}
    </div>
  );
}

function ReelItem({
  post,
  me,
  muted,
  onToggleMute,
  onChange,
  onDeleted,
  onOpenProfile,
  onOpenTag,
  onReport,
  onToast,
}: {
  post: ApiPost;
  me: Profile | null;
  muted: boolean;
  onToggleMute: () => void;
  onChange: (post: ApiPost) => void;
  onDeleted: (postId: string) => void;
  onOpenProfile: (idOrUsername: string) => void;
  onOpenTag: (tag: string) => void;
  onReport: (post: ApiPost) => void;
  onToast: (message: string) => void;
}) {
  const rootRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const sharePost = useSharePost();
  const video = post.media[0];
  const postRef = useRef(post);

  useEffect(() => {
    postRef.current = post;
  });

  // Play while at least 60% on screen; count a view after 2 s.
  useEffect(() => {
    const root = rootRef.current;
    const player = videoRef.current;

    if (!root || !player || typeof IntersectionObserver === "undefined") return;

    let viewTimer: ReturnType<typeof setTimeout> | null = null;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          void player.play().catch(() => undefined);
          viewTimer = setTimeout(() => recordView(postRef.current), 2000);
        } else {
          player.pause();
          if (viewTimer) clearTimeout(viewTimer);
        }
      },
      { threshold: 0.6 },
    );

    observer.observe(root);

    return () => {
      observer.disconnect();
      if (viewTimer) clearTimeout(viewTimer);
    };
  }, []);

  const togglePlay = () => {
    const player = videoRef.current;
    if (!player) return;

    if (player.paused) {
      void player.play().catch(() => undefined);
    } else {
      player.pause();
    }
  };

  const remove = async () => {
    setMenuOpen(false);

    if (!window.confirm(t("Delete this post? This can't be undone."))) return;

    const result = await apiRequest(`/api/posts/${post.id}`, { method: "DELETE" }, "Failed to delete the post");

    if (result.ok) onDeleted(post.id);
    else onToast(result.message);
  };

  const sideButton = "flex flex-col items-center gap-1 text-xs font-semibold text-white drop-shadow";

  return (
    <section
      ref={rootRef}
      aria-label={t("Reel by {name}", { name: post.author.displayName })}
      className="relative flex h-full w-full snap-start items-center justify-center overflow-hidden"
    >
      {video?.url ? (
        <video
          ref={videoRef}
          src={video.url}
          poster={video.posterUrl ?? undefined}
          muted={muted}
          loop
          playsInline
          preload="metadata"
          onClick={togglePlay}
          onPlay={() => setPaused(false)}
          onPause={() => setPaused(true)}
          className="h-full max-h-full w-full max-w-md object-contain"
        />
      ) : (
        <p className="text-sm text-white/60">{t("Media unavailable")}</p>
      )}

      {paused && (
        <span aria-hidden="true" className="pointer-events-none absolute text-white/80">
          <Play aria-hidden="true" size={64} fill="currentColor" />
        </span>
      )}

      {/* Sound */}
      <button
        type="button"
        onClick={onToggleMute}
        aria-label={muted ? t("Turn sound on") : t("Turn sound off")}
        className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white"
      >
        {muted ? <VolumeX aria-hidden="true" size={18} /> : <Volume2 aria-hidden="true" size={18} />}
      </button>

      {/* Side actions */}
      <div className="absolute bottom-24 right-3 flex flex-col items-center gap-4">
        <div className={sideButton}>
          <ReactionButton compact value={post.myReaction} onChange={(reaction) => void reactToPost(post, reaction, onChange, onToast)} />
          <span>{formatCount(post.likeCount)}</span>
        </div>
        <button type="button" onClick={() => setCommentsOpen(true)} aria-label={t("Comments")} className={sideButton}>
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/40">
            <MessageCircle aria-hidden="true" size={24} />
          </span>
          {formatCount(post.commentCount)}
        </button>
        {sharePost && (
          <button type="button" onClick={() => sharePost(post)} aria-label={t("Share")} className={sideButton}>
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/40">
              <Send aria-hidden="true" size={22} />
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => void toggleSaved(post, onChange, onToast, onToast)}
          aria-label={post.saved ? t("Unsave post") : t("Save post")}
          aria-pressed={post.saved}
          className={sideButton}
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/40">
            <Bookmark aria-hidden="true" size={24} fill={post.saved ? "currentColor" : "none"} />
          </span>
        </button>
        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-label={t("Post options")}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-black/40 text-white"
          >
            <Ellipsis aria-hidden="true" size={22} />
          </button>
          {menuOpen && (
            <div role="menu" className="absolute bottom-0 right-12 w-44 rounded-xl border border-(--border) bg-(--surface) p-1 shadow-xl">
              {post.isMine ? (
                <button type="button" role="menuitem" onClick={() => void remove()} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-red-400 hover:bg-(--surface-hover)">
                  <Trash2 aria-hidden="true" size={16} /> {t("Delete post")}
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onReport(post);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-red-400 hover:bg-(--surface-hover)"
                >
                  <Flag aria-hidden="true" size={16} /> {t("Report post")}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Author + caption */}
      <div className="absolute inset-x-0 bottom-0 space-y-2 bg-gradient-to-t from-black/80 to-transparent px-4 pb-5 pt-16 pr-20 text-white">
        <button type="button" onClick={() => onOpenProfile(post.author.id)} className="flex items-center gap-2">
          <Avatar src={post.author.avatarUrl ?? undefined} fallback={getInitial(post.author.displayName)} size="sm" />
          <span className="text-sm font-semibold drop-shadow">{post.author.displayName}</span>
        </button>
        {post.caption && (
          <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm drop-shadow">
            <RichText text={post.caption} onOpenTag={onOpenTag} onOpenProfile={onOpenProfile} />
          </p>
        )}
        {post.viewCount > 0 && <p className="text-xs text-white/70">{formatViews(post.viewCount)}</p>}
      </div>

      {/* Comments sheet */}
      {commentsOpen && (
        <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/50" onMouseDown={(event) => event.target === event.currentTarget && setCommentsOpen(false)}>
          <div role="dialog" aria-label={t("Comments")} className="max-h-[70%] overflow-y-auto rounded-t-2xl bg-(--surface)">
            <div className="flex items-center justify-between px-4 pt-3">
              <p className="text-sm font-semibold text-(--text-primary)">{t("Comments")}</p>
              <button type="button" onClick={() => setCommentsOpen(false)} aria-label={t("Close")} className="text-(--text-muted)">
                <X aria-hidden="true" size={20} />
              </button>
            </div>
            <PostComments
              postId={post.id}
              me={me}
              onCountChange={(delta) => onChange({ ...post, commentCount: Math.max(0, post.commentCount + delta) })}
              onOpenProfile={onOpenProfile}
              onOpenTag={onOpenTag}
              onError={onToast}
            />
          </div>
        </div>
      )}
    </section>
  );
}
