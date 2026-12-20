"use client";

import { useEffect, useRef, useState } from "react";
import { Star, X } from "lucide-react";

import type { MessageHit } from "@/lib/chat/organize";
import { getLocale, t } from "@/lib/i18n";

/* ============================================================
 * SEARCH ALL MESSAGES  /  STARRED MESSAGES
 *
 * One dialog, two modes. Clicking a result opens the chat and
 * scrolls to the message.
 * ============================================================ */

export interface MessageListDialogProps {
  mode: "search" | "starred" | null;
  /** Conversation names, to label each result. */
  conversationNames: Record<string, string>;
  onClose: () => void;
  onOpenMessage: (conversationId: string, messageId: string) => void;
  /** Starred mode: remove a star. */
  onUnstar?: (messageId: string) => void;
}

interface ListResponse {
  success: boolean;
  data?: MessageHit[];
  message?: string;
}

export function formatHitDate(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const locale = getLocale() === "km" ? "km-KH" : "en-US";

  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  }

  return date.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Wrap matches of `query` in <mark>. */
function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim().toLowerCase();

  if (!needle) {
    return <>{text}</>;
  }

  const parts: React.ReactNode[] = [];
  const lower = text.toLowerCase();
  let index = 0;

  while (index < text.length) {
    const found = lower.indexOf(needle, index);

    if (found === -1) {
      parts.push(text.slice(index));
      break;
    }

    if (found > index) parts.push(text.slice(index, found));
    parts.push(
      <mark key={found} className="rounded bg-amber-400/40 px-0.5 text-inherit">
        {text.slice(found, found + needle.length)}
      </mark>,
    );
    index = found + needle.length;
  }

  return <>{parts}</>;
}

export function MessageListDialog(props: MessageListDialogProps) {
  if (!props.mode) {
    return null;
  }

  return <MessageListDialogContent key={props.mode} {...props} mode={props.mode} />;
}

function MessageListDialogContent({
  mode,
  conversationNames,
  onClose,
  onOpenMessage,
  onUnstar,
}: MessageListDialogProps & { mode: "search" | "starred" }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<MessageHit[]>([]);
  const [loading, setLoading] = useState(mode === "starred");
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = async (url: string) => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);

    try {
      const response = await fetch(url, { cache: "no-store" });
      const result = (await response.json().catch(() => null)) as ListResponse | null;

      if (requestId !== requestRef.current) return;

      if (!response.ok || !result?.success) {
        setError(t(result?.message ?? "Something went wrong"));
        setHits([]);
      } else {
        setHits(result.data ?? []);
      }
    } catch {
      if (requestId === requestRef.current) setError(t("Network error"));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };

  // Starred: load once.
  useEffect(() => {
    if (mode !== "starred") return;
    const timer = window.setTimeout(() => void load("/api/stars"), 0);
    return () => window.clearTimeout(timer);
  }, [mode]);

  // Search: debounce while typing.
  useEffect(() => {
    if (mode !== "search") return;

    const text = query.trim();
    const timer = window.setTimeout(() => {
      if (text.length < 2) {
        requestRef.current += 1;
        setHits([]);
        setLoading(false);
        setError(null);
        return;
      }

      void load(`/api/search?q=${encodeURIComponent(text)}`);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [mode, query]);

  const title = mode === "search" ? t("Search all messages") : t("Starred messages");

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[10vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[75vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-(--border) bg-(--surface) shadow-2xl"
      >
        <div className="flex items-center gap-2 border-b border-(--border) p-3">
          {mode === "search" ? (
            <input
              autoFocus
              type="search"
              value={query}
              maxLength={100}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("Search messages in all chats...")}
              aria-label={t("Search all messages")}
              className="h-10 min-w-0 flex-1 rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none focus:border-(--primary)"
            />
          ) : (
            <h2 className="flex flex-1 items-center gap-2 px-1 text-base font-semibold text-(--text-primary)">
              <Star aria-hidden="true" size={18} className="text-amber-400" fill="currentColor" /> {title}
            </h2>
          )}

          <button
            type="button"
            aria-label={t("Close")}
            onClick={onClose}
            className="rounded-md p-2 text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {loading && <p className="p-4 text-center text-sm text-(--text-muted)">{t("Loading...")}</p>}

          {!loading && error && (
            <p role="alert" className="p-4 text-center text-sm text-red-400">
              {error}
            </p>
          )}

          {!loading && !error && hits.length === 0 && (
            <p className="p-4 text-center text-sm text-(--text-muted)">
              {mode === "starred"
                ? t("No starred messages. Use ☆ Star on a message to save it here.")
                : query.trim().length < 2
                  ? t("Type at least 2 characters")
                  : t("No messages found")}
            </p>
          )}

          {!loading &&
            hits.map((hit) => (
              <div key={hit.messageId} className="group flex items-start gap-2 rounded-lg hover:bg-(--surface-hover)">
                <button
                  type="button"
                  onClick={() => {
                    onOpenMessage(hit.conversationId, hit.messageId);
                    onClose();
                  }}
                  className="min-w-0 flex-1 p-2.5 text-left"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-(--text-muted)">
                    <span className="truncate">
                      <span className="font-medium text-(--text-secondary)">
                        {conversationNames[hit.conversationId] ?? t("Conversation")}
                      </span>
                      {" · "}
                      {hit.isMine ? t("You") : hit.senderName}
                    </span>
                    <span className="shrink-0">{formatHitDate(hit.createdAt)}</span>
                  </div>
                  <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-sm text-(--text-primary)">
                    <Highlight text={hit.text} query={mode === "search" ? query : ""} />
                  </p>
                </button>

                {mode === "starred" && onUnstar && (
                  <button
                    type="button"
                    aria-label={t("Remove star")}
                    title={t("Remove star")}
                    onClick={() => {
                      onUnstar(hit.messageId);
                      setHits((current) => current.filter((item) => item.messageId !== hit.messageId));
                    }}
                    className="m-2 rounded-md p-1.5 text-sm text-amber-400 opacity-60 hover:bg-(--surface) hover:opacity-100"
                  >
                    <Star aria-hidden="true" size={16} fill="currentColor" />
                  </button>
                )}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
