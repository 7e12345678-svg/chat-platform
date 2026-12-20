"use client";

import { useState } from "react";
import { ChartBar, X } from "lucide-react";

import { MAX_POLL_OPTIONS, type PollInput } from "@/lib/chat/rich";
import { t } from "@/lib/i18n";

export interface PollDialogProps {
  open: boolean;
  onClose: () => void;
  /** Resolves to an error message, or null when created. */
  onCreate: (input: PollInput) => Promise<string | null>;
}

const inputClass =
  "h-10 w-full rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none focus:border-(--primary)";

export function PollDialog({ open, onClose, onCreate }: PollDialogProps) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return null;
  }

  const filled = options.map((option) => option.trim()).filter(Boolean);
  const canSubmit = question.trim().length > 0 && filled.length >= 2 && !busy;

  const reset = () => {
    setQuestion("");
    setOptions(["", ""]);
    setAllowMultiple(false);
    setError(null);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (!canSubmit) {
      return;
    }

    setBusy(true);
    setError(null);

    const failure = await onCreate({ question: question.trim(), options: filled, allowMultiple });

    setBusy(false);

    if (failure) {
      setError(failure);
      return;
    }

    reset();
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
        aria-label={t("Create poll")}
        onSubmit={handleSubmit}
        className="max-h-[85vh] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl border border-(--border) bg-(--surface) p-5 shadow-2xl"
      >
        <h2 className="flex items-center gap-2 text-base font-semibold text-(--text-primary)">
          <ChartBar aria-hidden="true" size={18} className="text-(--primary)" /> {t("New poll")}
        </h2>

        <input
          autoFocus
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          maxLength={300}
          placeholder={t("Ask a question")}
          aria-label={t("Poll question")}
          className={inputClass}
        />

        <div className="space-y-2">
          {options.map((option, index) => (
            <div key={index} className="flex gap-2">
              <input
                value={option}
                onChange={(event) =>
                  setOptions((current) =>
                    current.map((value, itemIndex) => (itemIndex === index ? event.target.value : value)),
                  )
                }
                maxLength={100}
                placeholder={`Option ${index + 1}`}
                aria-label={`Option ${index + 1}`}
                className={inputClass}
              />
              {options.length > 2 && (
                <button
                  type="button"
                  aria-label={t("Remove option {n}", { n: index + 1 })}
                  onClick={() => setOptions((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                  className="shrink-0 rounded-lg px-2 text-(--text-muted) hover:bg-(--surface-hover)"
                >
                  <X aria-hidden="true" size={18} />
                </button>
              )}
            </div>
          ))}

          {options.length < MAX_POLL_OPTIONS && (
            <button
              type="button"
              onClick={() => setOptions((current) => [...current, ""])}
              className="text-sm text-(--primary) hover:underline"
            >
              + {t("Add option")}
            </button>
          )}
        </div>

        <label className="flex items-center gap-2 text-sm text-(--text-secondary)">
          <input
            type="checkbox"
            checked={allowMultiple}
            onChange={(event) => setAllowMultiple(event.target.checked)}
          />
          {t("Allow multiple answers")}
        </label>

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              reset();
              onClose();
            }}
            className="rounded-xl px-4 py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            {t("Cancel")}
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? t("Creating…") : t("Create poll")}
          </button>
        </div>
      </form>
    </div>
  );
}
