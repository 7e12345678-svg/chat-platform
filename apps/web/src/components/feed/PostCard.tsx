"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, BookmarkMinus, BookmarkPlus, Clapperboard, Ellipsis, Flag, Globe, Heart, MessageCircle, Pencil, Send, Trash2, Users } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { t } from "@/lib/i18n";
import { MAX_CAPTION_LENGTH, type ApiPost, type PostVisibility } from "@/lib/posts-shared";
import { apiRequest, formatComments, formatCount, formatPostTime, formatViews } from "@/lib/posts-client";
import { getInitial, type Profile } from "@/lib/profiles/profile";

import { MediaCarousel } from "./MediaCarousel";
import { DraftBar } from "./DraftBar";
import { useSharePost } from "./FeedContext";
import { reactToPost, recordView, toggleSaved } from "./postActions";
import { PostComments } from "./PostComments";
import { ReactionButton } from "./ReactionButton";
import { RichText } from "./RichText";

export interface PostCardProps {
  post: ApiPost;
  me: Profile | null;
  onChange: (post: ApiPost) => void;
  onDeleted: (postId: string) => void;
  onReport: (post: ApiPost) => void;
  /** Open a profile by id or username. */
  onOpenProfile: (idOrUsername: string) => void;
  onOpenTag: (tag: string) => void;
  onError: (message: string) => void;
  onToast?: (message: string) => void;
  /** Start with the comments open (post opened from the grid). */
  showComments?: boolean;
}

const LONG_CAPTION = 300;

export function PostCard({
  post,
  me,
  onChange,
  onDeleted,
  onReport,
  onOpenProfile,
  onOpenTag,
  onError,
  onToast,
  showComments = false,
}: PostCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const sharePost = useSharePost();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.caption ?? "");
  const [draftVisibility, setDraftVisibility] = useState<PostVisibility>(post.visibility);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(showComments);
  const [heart, setHeart] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;

    const close = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };

    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menuOpen]);

  const likeFromPhoto = () => {
    setHeart(true);
    setTimeout(() => setHeart(false), 700);

    if (!post.myReaction) void reactToPost(post, "❤️", onChange, onError);
  };

  const saveEdit = async () => {
    setSaving(true);

    const result = await apiRequest<ApiPost>(
      `/api/posts/${post.id}`,
      { method: "PATCH", body: JSON.stringify({ caption: draft, visibility: draftVisibility }) },
      "Failed to save the post",
    );

    setSaving(false);

    if (!result.ok) {
      onError(result.message);
      return;
    }

    onChange(result.data);
    setEditing(false);
  };

  const remove = async () => {
    setMenuOpen(false);

    if (!window.confirm(t("Delete this post? This can't be undone."))) return;

    const result = await apiRequest(`/api/posts/${post.id}`, { method: "DELETE" }, "Failed to delete the post");

    if (result.ok) {
      onDeleted(post.id);
    } else {
      onError(result.message);
    }
  };

  const caption = post.caption ?? "";
  const longCaption = caption.length > LONG_CAPTION && !expanded;
  const hasVideo = post.media.some((item) => item.kind === "video");
  const menuItemClass =
    "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-(--text-primary) hover:bg-(--surface-hover)";

  return (
    <article
      aria-label={t("Post by {name}", { name: post.author.displayName })}
      className="overflow-hidden rounded-2xl border border-(--border) bg-(--surface)"
    >
      {post.isMine && (post.isDraft || post.scheduledFor) && (
        <DraftBar post={post} onChange={onChange} onError={onError} onToast={onToast} />
      )}

      {/* Header */}
      <header className="flex items-center gap-3 px-4 py-3">
        <button
          type="button"
          onClick={() => onOpenProfile(post.author.id)}
          className="shrink-0"
          aria-label={t("Open {name}'s posts", { name: post.author.displayName })}
        >
          <Avatar src={post.author.avatarUrl ?? undefined} fallback={getInitial(post.author.displayName)} size="md" />
        </button>
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onOpenProfile(post.author.id)}
            className="block max-w-full truncate text-sm font-semibold text-(--text-primary) hover:underline"
          >
            {post.author.displayName}
          </button>
          <p className="flex items-center gap-1 text-xs text-(--text-muted)">
            <time dateTime={post.createdAt} title={new Date(post.createdAt).toLocaleString()}>
              {formatPostTime(post.createdAt)}
            </time>
            {post.isReel && (
              <span className="inline-flex items-center gap-1">
                · <Clapperboard aria-hidden="true" size={12} /> {t("Reel")}
              </span>
            )}
            {post.editedAt && <span>· {t("edited")}</span>}
            <span
              aria-label={post.visibility === "public" ? t("Public") : t("Friends")}
              title={post.visibility === "public" ? t("Public") : t("Friends")}
              className="inline-flex items-center gap-1"
            >
              · {post.visibility === "public" ? <Globe aria-hidden="true" size={12} /> : <Users aria-hidden="true" size={12} />}
            </span>
          </p>
        </div>

        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-label={t("Post options")}
            aria-expanded={menuOpen}
            className="flex h-8 w-8 items-center justify-center rounded-full text-(--text-muted) hover:bg-(--surface-hover)"
          >
            <Ellipsis aria-hidden="true" size={20} />
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 top-9 z-20 w-48 rounded-xl border border-(--border) bg-(--surface) p-1 shadow-xl">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  void toggleSaved(post, onChange, onError, onToast);
                }}
                className={menuItemClass}
              >
                {post.saved ? <BookmarkMinus aria-hidden="true" size={16} /> : <BookmarkPlus aria-hidden="true" size={16} />}
                {post.saved ? t("Unsave post") : t("Save post")}
              </button>
              {post.isMine ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setDraft(post.caption ?? "");
                      setDraftVisibility(post.visibility);
                      setEditing(true);
                    }}
                    className={menuItemClass}
                  >
                    <Pencil aria-hidden="true" size={16} /> {t("Edit post")}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void remove()}
                    className={`${menuItemClass} text-red-400`}
                  >
                    <Trash2 aria-hidden="true" size={16} /> {t("Delete post")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onReport(post);
                  }}
                  className={`${menuItemClass} text-red-400`}
                >
                  <Flag aria-hidden="true" size={16} /> {t("Report post")}
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Caption */}
      {editing ? (
        <div className="space-y-2 px-4 pb-3">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={MAX_CAPTION_LENGTH}
            rows={3}
            aria-label={t("Caption")}
            autoFocus
            className="w-full resize-none rounded-lg border border-(--border) bg-(--background) px-3 py-2 text-sm text-(--text-primary) outline-none focus:border-(--primary)"
          />
          <div className="flex items-center gap-2">
            <select
              value={draftVisibility}
              onChange={(event) => setDraftVisibility(event.target.value as PostVisibility)}
              aria-label={t("Who can see this")}
              className="rounded-md border border-(--border) bg-(--background) px-2 py-1 text-xs text-(--text-secondary)"
            >
              <option value="friends">{t("Friends")}</option>
              <option value="public">{t("Public")}</option>
            </select>
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={saving}
              className="ml-auto rounded-lg px-3 py-1.5 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
            >
              {t("Cancel")}
            </button>
            <button
              type="button"
              onClick={() => void saveEdit()}
              disabled={saving}
              className="rounded-lg bg-(--primary) px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {saving ? t("Saving…") : t("Save")}
            </button>
          </div>
        </div>
      ) : (
        caption && (
          <p className="whitespace-pre-wrap break-words px-4 pb-3 text-sm text-(--text-primary)">
            <RichText
              text={longCaption ? `${caption.slice(0, LONG_CAPTION)}… ` : caption}
              onOpenTag={onOpenTag}
              onOpenProfile={onOpenProfile}
            />
            {longCaption && (
              <button type="button" onClick={() => setExpanded(true)} className="font-medium text-(--text-muted) hover:underline">
                {t("See more")}
              </button>
            )}
          </p>
        )
      )}

      {/* Media */}
      {post.media.length > 0 && (
        <div className="relative">
          <MediaCarousel media={post.media} onDoubleClick={likeFromPhoto} onPlay={() => recordView(post)} />
          {heart && (
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex animate-ping items-center justify-center text-white drop-shadow-lg">
              <Heart aria-hidden="true" size={96} fill="currentColor" />
            </span>
          )}
        </div>
      )}

      {/* Counts + actions */}
      <div className="px-4 pt-2">
        {(post.likeCount > 0 || post.commentCount > 0 || (hasVideo && post.viewCount > 0)) && (
          <div className="flex items-center justify-between gap-3 pb-2 text-xs text-(--text-muted)">
            <span className="flex items-center gap-1">
              {post.likeCount > 0 && (
                <>
                  <span aria-hidden="true">{post.reactions.slice(0, 3).map((item) => item.emoji).join("")}</span>
                  <span aria-label={t("{n} reactions", { n: post.likeCount })}>{formatCount(post.likeCount)}</span>
                </>
              )}
            </span>
            <span className="flex gap-3">
              {post.commentCount > 0 && (
                <button type="button" onClick={() => setCommentsOpen(true)} className="hover:underline">
                  {formatComments(post.commentCount)}
                </button>
              )}
              {hasVideo && post.viewCount > 0 && <span>{formatViews(post.viewCount)}</span>}
            </span>
          </div>
        )}
        <div className="flex border-t border-(--border) py-1">
          <ReactionButton value={post.myReaction} onChange={(reaction) => void reactToPost(post, reaction, onChange, onError)} />
          <button
            type="button"
            onClick={() => setCommentsOpen((open) => !open)}
            aria-expanded={commentsOpen}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            <MessageCircle aria-hidden="true" size={18} /> {t("Comment")}
          </button>
          {sharePost && (
            <button
              type="button"
              onClick={() => sharePost(post)}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium text-(--text-secondary) hover:bg-(--surface-hover)"
            >
              <Send aria-hidden="true" size={18} /> {t("Share")}
            </button>
          )}
          <button
            type="button"
            onClick={() => void toggleSaved(post, onChange, onError, onToast)}
            aria-pressed={post.saved}
            aria-label={post.saved ? t("Unsave post") : t("Save post")}
            title={post.saved ? t("Unsave post") : t("Save post")}
            className="rounded-lg px-3 text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            <Bookmark aria-hidden="true" size={20} fill={post.saved ? "currentColor" : "none"} />
          </button>
        </div>
      </div>

      {commentsOpen && (
        <PostComments
          postId={post.id}
          me={me}
          onCountChange={(delta) => onChange({ ...post, commentCount: Math.max(0, post.commentCount + delta) })}
          onOpenProfile={onOpenProfile}
          onOpenTag={onOpenTag}
          onError={onError}
        />
      )}
    </article>
  );
}
