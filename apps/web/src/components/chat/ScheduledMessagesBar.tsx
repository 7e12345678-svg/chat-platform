"use client";

import { useState } from "react";
import { CalendarClock, ChevronDown, ChevronUp } from "lucide-react";

import type { ApiScheduledMessage } from "@/lib/chat/scheduled-shared";
import { t, tn } from "@/lib/i18n";
import { formatScheduled } from "@/lib/posts-client";

/* ============================================================
 * MY SCHEDULED MESSAGES (above the message box)
 *
 * Only the sender sees them. Folded: "2 scheduled messages".
 * Open: each with its time, Send now and Cancel.
 * ============================================================ */

export interface ScheduledMessagesBarProps {
  items: ApiScheduledMessage[];
  /** Each resolves to an error to show, or null. */
  onSendNow: (id: string) => Promise<string | null>;
  onCancel: (id: string) => Promise<string | null>;
}

export function ScheduledMessagesBar({ items, onSendNow, onCancel }: ScheduledMessagesBarProps) {
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (items.length === 0) {
    return null;
  }

  const run = async (id: string, action: (id: string) => Promise<string | null>) => {
    setBusyId(id);
    setError(null);
    setError(await action(id));
    setBusyId(null);
  };

  return (
    <div className="shrink-0 border-t border-(--border) bg-(--surface) px-3 py-2 sm:px-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 rounded-lg px-1 py-1 text-left text-sm text-(--text-secondary) hover:text-(--text-primary)"
      >
        <CalendarClock aria-hidden="true" size={16} className="shrink-0 text-(--primary)" />
        <span className="min-w-0 flex-1 truncate">
          {tn(items.length, "{n} scheduled message", "{n} scheduled messages")}
          {!open && <span className="text-(--text-muted)"> · {t("Next: {time}", { time: formatScheduled(items[0].sendAt) })}</span>}
        </span>
        {open ? <ChevronUp aria-hidden="true" size={16} /> : <ChevronDown aria-hidden="true" size={16} />}
      </button>

      {open && (
        <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto" aria-label={t("Scheduled messages")}>
          {items.map((item) => (
            <li key={item.id} className="rounded-xl bg-(--background) px-3 py-2">
              <p className="text-xs text-(--text-muted)">
                <time dateTime={item.sendAt}>{formatScheduled(item.sendAt)}</time>
              </p>
              <p className="line-clamp-2 text-sm whitespace-pre-wrap break-words text-(--text-primary)">{item.text}</p>
              <div className="mt-1 flex justify-end gap-1">
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void run(item.id, onSendNow)}
                  className="rounded-lg px-2.5 py-1 text-xs font-medium text-(--primary) hover:bg-(--surface-hover) disabled:opacity-50"
                >
                  {t("Send now")}
                </button>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void run(item.id, onCancel)}
                  className="rounded-lg px-2.5 py-1 text-xs text-(--text-secondary) hover:bg-(--surface-hover) disabled:opacity-50"
                >
                  {t("Cancel")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="mt-1 px-1 text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
