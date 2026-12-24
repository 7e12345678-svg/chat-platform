"use client";

import { useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { t } from "@/lib/i18n";
import { getInitial } from "@/lib/profiles/profile";

export interface ForwardTarget {
  id: string;
  name: string;
  avatarUrl?: string | null;
  kind?: "direct" | "group";
}

export interface ForwardDialogProps {
  open: boolean;
  /** Short description of the message being forwarded. */
  preview: string;
  conversations: ForwardTarget[];
  onClose: () => void;
  /** Resolves with an error message, or nothing on success. */
  onForward: (conversationId: string, newMessageId: string) => Promise<string | void>;
  /** Default "Forward message". */
  title?: string;
  /** Default "Forward to {name}" (a t() key with {name}). */
  sendLabel?: string;
  /** Extra buttons under the preview (e.g. Copy link). */
  actions?: ReactNode;
}

type RowState = "sending" | "sent" | { error: string };

/**
 * Pick conversations to forward a message to. Each row has its
 * own Send button, so one message can go to several chats.
 */
export function ForwardDialog(props: ForwardDialogProps) {
  if (!props.open) {
    return null;
  }

  return <ForwardDialogContent {...props} />;
}

function ForwardDialogContent({
  preview,
  conversations,
  onClose,
  onForward,
  title = "Forward message",
  sendLabel = "Forward to {name}",
  actions,
}: ForwardDialogProps) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Record<string, RowState>>({});
  /** The new message's id per chat: "Retry" sends the same one, so it can't arrive twice. */
  const [ids] = useState(() => new Map<string, string>());

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const needle = query.trim().toLocaleLowerCase();
  const visible = needle
    ? conversations.filter((item) => item.name.toLocaleLowerCase().includes(needle))
    : conversations;

  const send = async (conversationId: string) => {
    setRows((current) => ({ ...current, [conversationId]: "sending" }));

    const id = ids.get(conversationId) ?? crypto.randomUUID();
    ids.set(conversationId, id);

    const error = await onForward(conversationId, id);

    setRows((current) => ({
      ...current,
      [conversationId]: error ? { error } : "sent",
    }));
  };

  return (
    <div
      className="fixed inset-0 z-100 flex items-start justify-center bg-black/60 px-4 pt-[10vh] backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="forward-dialog-title"
        className="flex max-h-[75vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-(--border) bg-(--surface) shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-(--border) px-4 py-3">
          <h2 id="forward-dialog-title" className="text-sm font-semibold text-(--text-primary)">
            {t(title)}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-lg text-(--text-muted) hover:bg-(--surface-hover) hover:text-(--text-primary)"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <div className="space-y-2 border-b border-(--border) p-3">
          <p className="line-clamp-2 rounded-lg border-l-2 border-(--primary) bg-(--surface-hover) px-3 py-2 text-xs text-(--text-secondary)">
            {preview || "…"}
          </p>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search chats")}
            aria-label={t("Search chats")}
            autoFocus
            className="h-10 w-full rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none focus:border-(--primary) focus:ring-2 focus:ring-(--primary)/20"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {visible.length === 0 && (
            <p className="px-2 py-6 text-center text-sm text-(--text-muted)">{t("No chats found.")}</p>
          )}

          {visible.map((conversation) => {
            const state = rows[conversation.id];
            const error = typeof state === "object" ? state.error : null;

            return (
              <div
                key={conversation.id}
                className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-(--surface-hover)"
              >
                <Avatar
                  src={conversation.avatarUrl ?? undefined}
                  alt={conversation.name}
                  fallback={getInitial(conversation.name)}
                  size="md"
                />

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-(--text-primary)">
                    {conversation.name}
                  </p>
                  {error && <p className="truncate text-xs text-red-400">{error}</p>}
                </div>

                <button
                  type="button"
                  onClick={() => void send(conversation.id)}
                  disabled={state === "sending" || state === "sent"}
                  aria-label={t(sendLabel, { name: conversation.name })}
                  className={[
                    "rounded-lg px-3 py-1 text-xs font-medium transition disabled:cursor-default",
                    state === "sent"
                      ? "text-(--success)"
                      : "bg-(--primary) text-white hover:brightness-110 disabled:opacity-60",
                  ].join(" ")}
                >
                  {state === "sending" ? "…" : state === "sent" ? `${t("Sent")} ✓` : error ? t("Retry") : t("Send")}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
