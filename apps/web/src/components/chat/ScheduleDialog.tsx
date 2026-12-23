"use client";

import { useEffect, useState } from "react";
import { CalendarClock } from "lucide-react";

import {
  MAX_SCHEDULE_AHEAD_MS,
  MIN_SCHEDULE_AHEAD_MS,
  quickScheduleTimes,
  scheduleTimeProblem,
} from "@/lib/chat/scheduled-shared";
import { t } from "@/lib/i18n";
import { formatScheduled, toLocalInputValue } from "@/lib/posts-client";

export interface ScheduleDialogProps {
  open: boolean;
  /** The message, as written in the box. */
  text: string;
  onClose: () => void;
  /** Resolves to an error message, or null when scheduled. */
  onSchedule: (sendAt: Date) => Promise<string | null>;
}

/** An hour from now, on a 5-minute mark. */
function defaultTime(now: number): string {
  const date = new Date(now + 60 * 60 * 1000);
  date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5, 0, 0);
  return toLocalInputValue(date);
}

export function ScheduleDialog({ open, text, onClose, onSchedule }: ScheduleDialogProps) {
  const [openedAt] = useState(() => Date.now());
  const [value, setValue] = useState(() => defaultTime(openedAt));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  if (!open) {
    return null;
  }

  const quickTimes = quickScheduleTimes(new Date(openedAt));
  // "YYYY-MM-DDTHH:mm" without a zone is read as local time.
  const chosen = value ? new Date(value) : null;
  const chosenIso = chosen && !Number.isNaN(chosen.getTime()) ? chosen.toISOString() : null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;

    const problem = scheduleTimeProblem(chosenIso);

    if (problem || !chosen) {
      setError(t(problem ?? "Pick a time to send it"));
      return;
    }

    setBusy(true);
    setError(null);

    const failure = await onSchedule(chosen);

    setBusy(false);

    if (failure) {
      setError(failure);
      return;
    }

    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t("Schedule message")}
        // Our own check, so the message is in the reader's language.
        noValidate
        onSubmit={handleSubmit}
        className="max-h-[85vh] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl border border-(--border) bg-(--surface) p-5 shadow-2xl"
      >
        <h2 className="flex items-center gap-2 text-base font-semibold text-(--text-primary)">
          <CalendarClock aria-hidden="true" size={18} className="text-(--primary)" /> {t("Schedule message")}
        </h2>

        <p className="line-clamp-3 rounded-xl bg-(--background) px-3 py-2 text-sm whitespace-pre-wrap break-words text-(--text-secondary)">
          {text}
        </p>

        <div className="flex flex-wrap gap-2" role="group" aria-label={t("Quick times")}>
          {quickTimes.map((quick) => {
            const quickValue = toLocalInputValue(quick.at);
            return (
              <button
                key={quick.label}
                type="button"
                aria-pressed={value === quickValue}
                onClick={() => {
                  setValue(quickValue);
                  setError(null);
                }}
                className={[
                  "rounded-full border px-3 py-1.5 text-sm transition-colors",
                  value === quickValue
                    ? "border-(--primary) bg-(--primary)/10 text-(--primary)"
                    : "border-(--border) text-(--text-secondary) hover:bg-(--surface-hover)",
                ].join(" ")}
              >
                {t(quick.label)}
              </button>
            );
          })}
        </div>

        <input
          type="datetime-local"
          value={value}
          min={toLocalInputValue(new Date(openedAt + MIN_SCHEDULE_AHEAD_MS))}
          max={toLocalInputValue(new Date(openedAt + MAX_SCHEDULE_AHEAD_MS))}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
          aria-label={t("Send on")}
          className="w-full rounded-lg border border-(--border) bg-(--background) px-3 py-2 text-sm text-(--text-primary)"
        />

        {chosenIso && (
          <p className="text-xs text-(--text-muted)">{t("It will be sent {time}.", { time: formatScheduled(chosenIso) })}</p>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            {t("Cancel")}
          </button>
          <button
            type="submit"
            disabled={busy || !chosenIso}
            className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? t("Scheduling…") : t("Schedule")}
          </button>
        </div>
      </form>
    </div>
  );
}
