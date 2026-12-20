"use client";

import { useEffect, useRef, useState } from "react";

import { Avatar } from "@/components/ui/Avatar";
import { t } from "@/lib/i18n";
import {
  MAX_CAPTION_LENGTH,
  MAX_COMMENT_LENGTH,
  type ApiComment,
  type ApiPost,
  type PostVisibility,
} from "@/lib/posts-shared";
import { apiRequest, formatComments, formatLikes, formatPostTime } from "@/lib/posts-client";
import { getInitial, type Profile } from "@/lib/profiles/profile";

import { MediaCarousel } from "./MediaCarousel";

export interface PostCardProps {
  post: ApiPost;
  me: Profile | null;
  onChange: (post: ApiPost) => void;
  onDeleted: (postId: string) => void;
  onReport: (post: ApiPost) => void;
  onOpenAuthor: (author: Profile) => void;
  onError: (message: string) => void;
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
  onOpenAuthor,
  onError,
  showComments = false,
}: PostCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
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

  const toggleLike = async (liked = !post.likedByMe) => {
    if (liked === post.likedByMe) return;

    // Optimistic: show it now, put it back on failure.
    const before = post;
    onChange({ ...post, likedByMe: liked, likeCount: Math.max(0, post.likeCount + (liked ? 1 : -1)) });

    const result = await apiRequest<{ liked: boolean; likeCount: number }>(
      `/api/posts/${post.id}/like`,
      { method: "POST", body: JSON.stringify({ liked }) },
      "Failed to save the like",
    );

    if (result.ok) {
      onChange({ ...before, likedByMe: result.data.liked, likeCount: result.data.likeCount });
    } else {
      onChange(before);
      onError(result.message);
    }
  };

  const likeFromPhoto = () => {
    setHeart(true);
    setTimeout(() => setHeart(false), 700);
    void toggleLike(true);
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

  return (
    <article
      aria-label={t("Post by {name}", { name: post.author.displayName })}
      className="overflow-hidden rounded-2xl border border-(--border) bg-(--surface)"
    >
      {/* Header */}
      <header className="flex items-center gap-3 px-4 py-3">
        <button type="button" onClick={() => onOpenAuthor(post.author)} className="shrink-0" aria-label={t("Open {name}'s posts", { name: post.author.displayName })}>
          <Avatar src={post.author.avatarUrl ?? undefined} fallback={getInitial(post.author.displayName)} size="md" />
        </button>
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onOpenAuthor(post.author)}
            className="block max-w-full truncate text-sm font-semibold text-(--text-primary) hover:underline"
          >
            {post.author.displayName}
          </button>
          <p className="flex items-center gap-1 text-xs text-(--text-muted)">
            <time dateTime={post.createdAt} title={new Date(post.createdAt).toLocaleString()}>
              {formatPostTime(post.createdAt)}
            </time>
            {post.editedAt && <span>· {t("edited")}</span>}
            <span aria-label={post.visibility === "public" ? t("Public") : t("Friends")} title={post.visibility === "public" ? t("Public") : t("Friends")}>
              · {post.visibility === "public" ? "🌍" : "👥"}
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
            ⋯
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 top-9 z-20 w-44 rounded-xl border border-(--border) bg-(--surface) p-1 shadow-xl">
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
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-(--text-primary) hover:bg-(--surface-hover)"
                  >
                    ✏️ {t("Edit post")}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void remove()}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-red-400 hover:bg-(--surface-hover)"
                  >
                    🗑️ {t("Delete post")}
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
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-red-400 hover:bg-(--surface-hover)"
                >
                  🚩 {t("Report post")}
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
              <option value="friends">👥 {t("Friends")}</option>
              <option value="public">🌍 {t("Public")}</option>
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
            {longCaption ? `${caption.slice(0, LONG_CAPTION)}… ` : caption}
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
          <MediaCarousel media={post.media} onDoubleClick={likeFromPhoto} />
          {heart && (
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex animate-ping items-center justify-center text-7xl">
              ❤️
            </span>
          )}
        </div>
      )}

      {/* Counts + actions */}
      <div className="px-4 pt-2">
        {(post.likeCount > 0 || post.commentCount > 0) && (
          <div className="flex justify-between pb-2 text-xs text-(--text-muted)">
            <span>{post.likeCount > 0 ? `❤️ ${formatLikes(post.likeCount)}` : ""}</span>
            {post.commentCount > 0 && (
              <button type="button" onClick={() => setCommentsOpen(true)} className="hover:underline">
                {formatComments(post.commentCount)}
              </button>
            )}
          </div>
        )}
        <div className="flex border-t border-(--border) py-1">
          <button
            type="button"
            onClick={() => void toggleLike()}
            aria-pressed={post.likedByMe}
            className={[
              "flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium hover:bg-(--surface-hover)",
              post.likedByMe ? "text-red-400" : "text-(--text-secondary)",
            ].join(" ")}
          >
            {post.likedByMe ? "❤️" : "🤍"} {t("Like")}
          </button>
          <button
            type="button"
            onClick={() => setCommentsOpen((open) => !open)}
            aria-expanded={commentsOpen}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            💬 {t("Comment")}
          </button>
        </div>
      </div>

      {commentsOpen && (
        <PostComments
          post={post}
          me={me}
          onCountChange={(delta) => onChange({ ...post, commentCount: Math.max(0, post.commentCount + delta) })}
          onOpenAuthor={onOpenAuthor}
          onError={onError}
        />
      )}
    </article>
  );
}

/* ============================================================
 * COMMENTS
 * ============================================================ */

function PostComments({
  post,
  me,
  onCountChange,
  onOpenAuthor,
  onError,
}: {
  post: ApiPost;
  me: Profile | null;
  onCountChange: (delta: number) => void;
  onOpenAuthor: (author: Profile) => void;
  onError: (message: string) => void;
}) {
  const [comments, setComments] = useState<ApiComment[] | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void apiRequest<ApiComment[]>(`/api/posts/${post.id}/comments`, {}, "Failed to load comments").then((result) => {
      if (cancelled) return;

      if (result.ok) {
        setComments(result.data);
      } else {
        setComments([]);
        onError(result.message);
      }
    });

    return () => {
      cancelled = true;
    };
    // Load once per post; onError is a fresh function every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post.id]);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();

    const content = text.trim();

    if (!content || sending) return;

    setSending(true);

    const result = await apiRequest<ApiComment>(
      `/api/posts/${post.id}/comments`,
      { method: "POST", body: JSON.stringify({ content }) },
      "Failed to post the comment",
    );

    setSending(false);

    if (!result.ok) {
      onError(result.message);
      return;
    }

    setText("");
    setComments((current) => [...(current ?? []), result.data]);
    onCountChange(1);
  };

  const remove = async (comment: ApiComment) => {
    const result = await apiRequest(
      `/api/posts/${post.id}/comments/${comment.id}`,
      { method: "DELETE" },
      "Failed to delete the comment",
    );

    if (!result.ok) {
      onError(result.message);
      return;
    }

    setComments((current) => (current ?? []).filter((item) => item.id !== comment.id));
    onCountChange(-1);
  };

  return (
    <div className="space-y-3 border-t border-(--border) px-4 py-3">
      {comments === null ? (
        <p className="text-xs text-(--text-muted)">{t("Loading comments…")}</p>
      ) : comments.length === 0 ? (
        <p className="text-xs text-(--text-muted)">{t("No comments yet. Be the first!")}</p>
      ) : (
        <ul className="space-y-2" aria-label={t("Comments")}>
          {comments.map((comment) => (
            <li key={comment.id} className="group flex items-start gap-2">
              <button type="button" onClick={() => onOpenAuthor(comment.author)} className="shrink-0">
                <Avatar src={comment.author.avatarUrl ?? undefined} fallback={getInitial(comment.author.displayName)} size="sm" />
              </button>
              <div className="min-w-0">
                <div className="rounded-2xl bg-(--background) px-3 py-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenAuthor(comment.author)}
                    className="text-xs font-semibold text-(--text-primary) hover:underline"
                  >
                    {comment.author.displayName}
                  </button>
                  <p className="whitespace-pre-wrap break-words text-sm text-(--text-primary)">{comment.content}</p>
                </div>
                <div className="flex gap-3 px-3 pt-0.5 text-[11px] text-(--text-muted)">
                  <time dateTime={comment.createdAt}>{formatPostTime(comment.createdAt)}</time>
                  {comment.canDelete && (
                    <button type="button" onClick={() => void remove(comment)} className="hover:text-red-400">
                      {t("Delete")}
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={send} className="flex items-center gap-2">
        <Avatar src={me?.avatarUrl ?? undefined} fallback={getInitial(me?.displayName)} size="sm" />
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={MAX_COMMENT_LENGTH}
          placeholder={t("Write a comment…")}
          aria-label={t("Write a comment…")}
          className="h-9 min-w-0 flex-1 rounded-full border border-(--border) bg-(--background) px-4 text-sm text-(--text-primary) outline-none focus:border-(--primary)"
        />
        <button
          type="submit"
          disabled={!text.trim() || sending}
          aria-label={t("Send comment")}
          className="rounded-full bg-(--primary) px-3 py-1.5 text-sm text-white disabled:opacity-40"
        >
          ➤
        </button>
      </form>
    </div>
  );
}
