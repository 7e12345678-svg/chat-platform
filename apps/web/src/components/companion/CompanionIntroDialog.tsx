"use client";

import { useEffect, useState, type ReactNode } from "react";
import { MessagesSquare, ShieldCheck } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { COMPANION_AVATAR, COMPANION_NAME } from "@/lib/companion/shared";
import { t } from "@/lib/i18n";

export interface CompanionIntroDialogProps {
  /** Can the AI answer yet? */
  ready: boolean;
  onClose: () => void;
  /** Opens the chat. Resolves with an error message to show, or with nothing. */
  onStart: () => Promise<string | void>;
}

/**
 * Shown before the first message to the AI: what it is, where the
 * words go, and that it is for adults. Render it only while open.
 */
export function CompanionIntroDialog({ ready, onClose, onStart }: CompanionIntroDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };

    window.addEventListener("keydown", closeOnEscape);

    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose, busy]);

  const start = async () => {
    setBusy(true);
    setError(null);

    const failure = await onStart();

    setBusy(false);
    setError(failure ?? null);
  };

  return (
    <div
      className="fixed inset-0 z-100 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="companion-title"
        className="max-h-full w-full max-w-sm overflow-y-auto rounded-2xl border border-(--border) bg-(--surface) p-5 shadow-2xl"
      >
        <div className="flex flex-col items-center text-center">
          <Avatar src={COMPANION_AVATAR} alt="" size="xl" />
          <h2 id="companion-title" className="mt-3 text-lg font-semibold text-(--text-primary)">
            {COMPANION_NAME}
          </h2>
          <p className="mt-0.5 text-sm text-(--text-secondary)">{t("AI · not a person")}</p>
        </div>

        <ul className="mt-5 space-y-3">
          <Point icon={<MessagesSquare aria-hidden="true" size={18} />}>
            {t("It answers at any hour, in the language you write in. It can be wrong, so ask a real person about important things.")}
          </Point>
          <Point icon={<ShieldCheck aria-hidden="true" size={18} />}>
            {t("What you write here and your name go to Claude, an AI by Anthropic, to be answered. Your other chats are never sent.")}
          </Point>
          <Point icon={<span aria-hidden="true" className="text-xs font-bold">18+</span>}>
            {t("Only for people who are 18 or older.")}
          </Point>
        </ul>

        {!ready && (
          <p className="mt-4 rounded-lg bg-(--background) px-3 py-2 text-sm text-(--text-secondary)">
            {t("It can't answer yet. You can start chatting here soon.")}
          </p>
        )}

        {error && (
          <p role="alert" className="mt-4 text-sm text-red-400">
            {t(error)}
          </p>
        )}

        <div className="mt-5 space-y-2">
          <button
            type="button"
            onClick={() => void start()}
            disabled={!ready || busy}
            className={`w-full rounded-xl px-4 py-2.5 text-sm font-medium transition disabled:cursor-not-allowed ${
              ready
                ? "bg-(--primary) text-white hover:brightness-110 disabled:opacity-50"
                : "bg-(--surface-hover) text-(--text-secondary)"
            }`}
          >
            {!ready ? t("Coming soon") : busy ? t("Opening…") : t("I'm 18 or older, start chatting")}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="w-full rounded-xl px-4 py-2 text-sm text-(--text-secondary) transition hover:bg-(--surface-hover) disabled:opacity-50"
          >
            {ready ? t("Not now") : t("Close")}
          </button>
        </div>
      </div>
    </div>
  );
}

function Point({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex gap-3 text-sm text-(--text-secondary)">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-(--surface-hover) text-(--text-primary)">
        {icon}
      </span>
      <span className="min-w-0 self-center">{children}</span>
    </li>
  );
}
