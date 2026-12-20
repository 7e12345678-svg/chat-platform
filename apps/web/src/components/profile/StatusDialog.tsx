"use client";

import { useState } from "react";

import type { UserStatus } from "@/lib/profiles/profile";
import { t } from "@/lib/i18n";

export interface StatusInput {
  emoji: string | null;
  text: string | null;
  clearAfterMinutes: number | null;
}

export interface StatusDialogProps {
  open: boolean;
  current: UserStatus | null | undefined;
  onClose: () => void;
  /** null clears the status. Resolves to an error or null. */
  onSave: (status: StatusInput | null) => Promise<string | null>;
}

const EMOJIS = ["💬", "🎯", "📅", "🏠", "🚗", "🍔", "🤒", "🌴", "🎮", "📚", "😴", "🔕"];

const PRESETS: { emoji: string; text: string; minutes: number | null }[] = [
  { emoji: "📅", text: "In a meeting", minutes: 60 },
  { emoji: "🚗", text: "Commuting", minutes: 30 },
  { emoji: "🤒", text: "Out sick", minutes: 24 * 60 },
  { emoji: "🌴", text: "On vacation", minutes: null },
  { emoji: "🔕", text: "Do not disturb", minutes: 4 * 60 },
];

const CLEAR_OPTIONS: { label: string; minutes: number | null }[] = [
  { label: "Don't clear", minutes: null },
  { label: "30 minutes", minutes: 30 },
  { label: "1 hour", minutes: 60 },
  { label: "4 hours", minutes: 4 * 60 },
  { label: "Today", minutes: -1 },
  { label: "This week", minutes: 7 * 24 * 60 },
];

/** Minutes until local midnight ("Today"). */
function minutesUntilMidnight(now = new Date()): number {
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return Math.max(1, Math.round((midnight.getTime() - now.getTime()) / 60_000));
}

export function StatusDialog(props: StatusDialogProps) {
  if (!props.open) {
    return null;
  }

  return <StatusDialogContent {...props} />;
}

function StatusDialogContent({ current, onClose, onSave }: StatusDialogProps) {
  const [emoji, setEmoji] = useState<string | null>(current?.emoji ?? "💬");
  const [text, setText] = useState(current?.text ?? "");
  const [clearAfter, setClearAfter] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (status: StatusInput | null) => {
    setBusy(true);
    setError(null);

    const failure = await onSave(status);

    setBusy(false);

    if (failure) {
      setError(failure);
      return;
    }

    onClose();
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (!text.trim()) {
      void save(null);
      return;
    }

    void save({
      emoji,
      text: text.trim(),
      clearAfterMinutes: clearAfter === -1 ? minutesUntilMidnight() : clearAfter,
    });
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
        aria-label={t("Set a status")}
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-3 rounded-2xl border border-(--border) bg-(--surface) p-5 shadow-2xl"
      >
        <h2 className="text-base font-semibold text-(--text-primary)">{t("Set a status")}</h2>

        <div className="flex items-center gap-2 rounded-lg border border-(--border) bg-(--background) px-2 focus-within:border-(--primary)">
          <span className="text-xl" aria-hidden>
            {emoji ?? "💬"}
          </span>
          <input
            autoFocus
            value={text}
            maxLength={80}
            onChange={(event) => setText(event.target.value)}
            placeholder={t("What's happening?")}
            aria-label={t("Status text")}
            className="h-10 min-w-0 flex-1 bg-transparent text-sm text-(--text-primary) outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-1" role="group" aria-label={t("Status emoji")}>
          {EMOJIS.map((item) => (
            <button
              key={item}
              type="button"
              aria-label={`Use ${item}`}
              aria-pressed={emoji === item}
              onClick={() => setEmoji(item)}
              className={[
                "h-8 w-8 rounded-lg text-lg transition hover:bg-(--surface-hover)",
                emoji === item ? "bg-(--surface-hover) ring-1 ring-(--primary)" : "",
              ].join(" ")}
            >
              {item}
            </button>
          ))}
        </div>

        <div className="space-y-1">
          {PRESETS.map((preset) => (
            <button
              key={preset.text}
              type="button"
              onClick={() => {
                setEmoji(preset.emoji);
                setText(t(preset.text));
                setClearAfter(preset.minutes);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
            >
              <span>{preset.emoji}</span>
              <span>{t(preset.text)}</span>
            </button>
          ))}
        </div>

        <label className="flex items-center justify-between gap-2 text-sm text-(--text-secondary)">
          {t("Clear after")}
          <select
            value={String(clearAfter)}
            onChange={(event) =>
              setClearAfter(event.target.value === "null" ? null : Number(event.target.value))
            }
            className="rounded-lg border border-(--border) bg-(--background) px-2 py-1 text-sm text-(--text-primary)"
          >
            {CLEAR_OPTIONS.map((option) => (
              <option key={option.label} value={String(option.minutes)}>
                {t(option.label)}
              </option>
            ))}
          </select>
        </label>

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between gap-2">
          {current ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void save(null)}
              className="text-sm text-red-400 hover:underline"
            >
              {t("Clear status")}
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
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
              disabled={busy}
              className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy ? t("Saving…") : t("Save")}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
