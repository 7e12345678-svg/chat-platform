"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { SendHorizontal, X } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { t } from "@/lib/i18n";
import { MAX_COMMENT_LENGTH, type ApiComment } from "@/lib/posts-shared";
import { apiRequest, formatPostTime } from "@/lib/posts-client";
import { getInitial, type Profile } from "@/lib/profiles/profile";

import { RichText } from "./RichText";

export interface PostCommentsProps {
  postId: string;
  me: Profile | null;
  onCountChange: (delta: number) => void;
  onOpenProfile: (idOrUsername: string) => void;
  onOpenTag?: (tag: string) => void;
  onError: (message: string) => void;
  /** Reels: dark sheet. */
  className?: string;
}

/** Comments of a post, with one level of replies. */
export function PostComments({
  postId,
  me,
  onCountChange,
  onOpenProfile,
  onOpenTag,
  onError,
  className = "",
}: PostCommentsProps) {
  const [comments, setComments] = useState<ApiComment[] | null>(null);
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState<ApiComment | null>(null);
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // onError is a fresh function every render: not a reason to reload.
  const reportError = useEffectEvent((message: string) => onError(message));

  useEffect(() => {
    let cancelled = false;

    void apiRequest<ApiComment[]>(`/api/posts/${postId}/comments`, {}, "Failed to load comments").then((result) => {
      if (cancelled) return;

      if (result.ok) {
        setComments(result.data);
      } else {
        setComments([]);
        reportError(result.message);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [postId]);

  const startReply = (comment: ApiComment) => {
    setReplyTo(comment);
    setText(comment.author.id === me?.id ? "" : `@${comment.author.username} `);
    inputRef.current?.focus();
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();

    const content = text.trim();

    if (!content || sending) return;

    setSending(true);

    const result = await apiRequest<ApiComment>(
      `/api/posts/${postId}/comments`,
      { method: "POST", body: JSON.stringify({ content, ...(replyTo ? { parentId: replyTo.id } : {}) }) },
      "Failed to post the comment",
    );

    setSending(false);

    if (!result.ok) {
      onError(result.message);
      return;
    }

    setText("");
    setReplyTo(null);
    setComments((current) => [...(current ?? []), result.data]);
    onCountChange(1);
  };

  const remove = async (comment: ApiComment) => {
    const result = await apiRequest(`/api/posts/${postId}/comments/${comment.id}`, { method: "DELETE" }, "Failed to delete the comment");

    if (!result.ok) {
      onError(result.message);
      return;
    }

    // Replies go with their comment.
    const gone = new Set([comment.id]);
    const left = (comments ?? []).filter((item) => {
      const removed = gone.has(item.id) || (item.parentId !== null && gone.has(item.parentId));
      return !removed;
    });

    onCountChange(left.length - (comments ?? []).length);
    setComments(left);
  };

  const all = comments ?? [];
  const ids = new Set(all.map((comment) => comment.id));
  // Replies whose comment isn't loaded are shown as top comments.
  const top = all.filter((comment) => !comment.parentId || !ids.has(comment.parentId));
  const repliesOf = (id: string) => all.filter((comment) => comment.parentId === id);

  const renderComment = (comment: ApiComment, isReply: boolean) => (
    <li key={comment.id} className={["flex items-start gap-2", isReply ? "ml-10" : ""].join(" ")}>
      <button type="button" onClick={() => onOpenProfile(comment.author.id)} className="shrink-0">
        <Avatar src={comment.author.avatarUrl ?? undefined} fallback={getInitial(comment.author.displayName)} size="sm" />
      </button>
      <div className="min-w-0">
        <div className="rounded-2xl bg-(--background) px-3 py-1.5">
          <button
            type="button"
            onClick={() => onOpenProfile(comment.author.id)}
            className="text-xs font-semibold text-(--text-primary) hover:underline"
          >
            {comment.author.displayName}
          </button>
          <p className="whitespace-pre-wrap break-words text-sm text-(--text-primary)">
            <RichText text={comment.content} onOpenTag={onOpenTag} onOpenProfile={onOpenProfile} />
          </p>
        </div>
        <div className="flex gap-3 px-3 pt-0.5 text-[11px] text-(--text-muted)">
          <time dateTime={comment.createdAt}>{formatPostTime(comment.createdAt)}</time>
          <button type="button" onClick={() => startReply(comment)} className="font-medium hover:text-(--text-primary)">
            {t("Reply")}
          </button>
          {comment.canDelete && (
            <button type="button" onClick={() => void remove(comment)} className="hover:text-red-400">
              {t("Delete")}
            </button>
          )}
        </div>
      </div>
    </li>
  );

  return (
    <div className={["space-y-3 border-t border-(--border) px-4 py-3", className].join(" ")}>
      {comments === null ? (
        <p className="text-xs text-(--text-muted)">{t("Loading comments…")}</p>
      ) : all.length === 0 ? (
        <p className="text-xs text-(--text-muted)">{t("No comments yet. Be the first!")}</p>
      ) : (
        <ul className="space-y-2" aria-label={t("Comments")}>
          {top.map((comment) => [renderComment(comment, false), ...repliesOf(comment.id).map((reply) => renderComment(reply, true))])}
        </ul>
      )}

      {replyTo && (
        <p className="flex items-center gap-2 text-xs text-(--text-muted)">
          {t("Replying to {name}", { name: replyTo.author.displayName })}
          <button
            type="button"
            onClick={() => {
              setReplyTo(null);
              setText("");
            }}
            aria-label={t("Cancel reply")}
            className="hover:text-(--text-primary)"
          >
            <X aria-hidden="true" size={14} />
          </button>
        </p>
      )}

      <form onSubmit={send} className="flex items-center gap-2">
        <Avatar src={me?.avatarUrl ?? undefined} fallback={getInitial(me?.displayName)} size="sm" />
        <input
          ref={inputRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={MAX_COMMENT_LENGTH}
          placeholder={replyTo ? t("Write a reply…") : t("Write a comment…")}
          aria-label={t("Write a comment…")}
          className="h-9 min-w-0 flex-1 rounded-full border border-(--border) bg-(--background) px-4 text-sm text-(--text-primary) outline-none focus:border-(--primary)"
        />
        <button
          type="submit"
          disabled={!text.trim() || sending}
          aria-label={t("Send comment")}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-(--primary) text-white disabled:opacity-40"
        >
          <SendHorizontal aria-hidden="true" size={16} />
        </button>
      </form>
    </div>
  );
}
