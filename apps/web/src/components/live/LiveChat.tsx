"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Heart, SendHorizontal } from "lucide-react";

import { t } from "@/lib/i18n";
import { MAX_LIVE_COMMENT, type ApiLiveComment } from "@/lib/live/shared";

export interface LiveChatProps {
  comments: ApiLiveComment[];
  /** Hearts so far: each new one floats up the side. */
  hearts: number;
  /** Error text, or null once sent. Without it, no comment box. */
  onComment?: (text: string) => Promise<string | null>;
  onHeart?: () => void;
}

/** Hearts floating at once; older ones are already gone. */
const MAX_FLOATING_HEARTS = 8;

/**
 * Comments over the live video ("name: text"), the hearts floating
 * up, and, for viewers, the comment box and the heart button.
 */
export function LiveChat({ comments, hearts, onComment, onHeart }: LiveChatProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const shown = comments.filter((comment) => comment.kind === "comment");
  const lastId = shown.at(-1)?.id;

  // The newest comment stays in view.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [lastId]);

  // One element per recent heart, keyed by its number: a new heart
  // mounts (and floats); its animation leaves it invisible.
  const firstHeart = Math.max(0, hearts - MAX_FLOATING_HEARTS);
  const floating = Array.from({ length: Math.max(0, hearts - firstHeart) }, (_, index) => firstHeart + index);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();

    if (!value || !onComment || sending) return;

    setSending(true);
    const failure = await onComment(value);
    setSending(false);
    setError(failure);
    if (!failure) setText("");
  };

  return (
    <div className="relative flex flex-col gap-2 px-3">
      <div aria-hidden="true" className="pointer-events-none absolute bottom-full right-4 h-64 w-16">
        {floating.map((heart) => (
          <span
            key={heart}
            className="live-heart text-2xl text-red-500"
            style={{ right: `${(heart % 4) * 10}px` }}
          >
            ❤
          </span>
        ))}
      </div>

      <ul
        ref={listRef}
        aria-label={t("Comments")}
        className="flex max-h-48 flex-col gap-1 overflow-y-auto text-sm [mask-image:linear-gradient(to_bottom,transparent,black_2rem)] sm:max-w-md"
      >
        {shown.map((comment) => (
          <li key={comment.id} className="break-words drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]">
            <span className="font-semibold">{comment.authorName ?? t("Someone")}:</span> {comment.text}
          </li>
        ))}
      </ul>

      {error && (
        <p role="alert" className="text-sm text-red-300">
          {t(error)}
        </p>
      )}

      {onComment && onHeart && (
        <form onSubmit={submit} className="flex items-center gap-2">
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-label={t("Comment…")}
            placeholder={t("Comment…")}
            maxLength={MAX_LIVE_COMMENT}
            enterKeyHint="send"
            className="min-w-0 flex-1 rounded-full border border-white/30 bg-black/40 px-4 py-2 text-base text-white placeholder:text-white/60 focus:border-white focus:outline-none"
          />
          <button
            type="submit"
            aria-label={t("Send")}
            disabled={!text.trim() || sending}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 transition hover:bg-white/25 disabled:opacity-40"
          >
            <SendHorizontal aria-hidden="true" size={18} />
          </button>
          <button
            type="button"
            aria-label={t("Send a heart")}
            onClick={onHeart}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-red-500 transition hover:bg-white/25 active:scale-90"
          >
            <Heart aria-hidden="true" size={20} fill="currentColor" />
          </button>
        </form>
      )}
    </div>
  );
}
