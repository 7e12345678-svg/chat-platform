"use client";

import { useState } from "react";
import { Flag } from "lucide-react";

import { t } from "@/lib/i18n";
import { REPORT_REASONS, type ReportReason } from "@/lib/moderation-shared";

export interface ReportTarget {
  messageId?: string;
  postId?: string;
  userId?: string;
  /** What is shown at the top, e.g. the message text or a name. */
  label: string;
}

export interface ReportDialogProps {
  target: ReportTarget | null;
  onClose: () => void;
  /** Resolves to an error message or null. */
  onSubmit: (input: {
    reason: ReportReason;
    details?: string;
    messageId?: string;
    postId?: string;
    userId?: string;
  }) => Promise<string | null>;
  /** Offer to block the user after reporting. */
  onBlock?: (userId: string) => void;
}

export function ReportDialog(props: ReportDialogProps) {
  if (!props.target) {
    return null;
  }

  return <ReportDialogContent {...props} target={props.target} />;
}

function ReportDialogContent({
  target,
  onClose,
  onSubmit,
  onBlock,
}: ReportDialogProps & { target: ReportTarget }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (!reason) return;

    setBusy(true);
    setError(null);

    const failure = await onSubmit({
      reason,
      details: details.trim() || undefined,
      messageId: target.messageId,
      postId: target.postId,
      userId: target.userId,
    });

    setBusy(false);

    if (failure) {
      setError(failure);
      return;
    }

    setDone(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={(target.messageId ? t("Report message") : target.postId ? t("Report post") : t("Report user"))}
        className="w-full max-w-sm space-y-3 rounded-2xl border border-(--border) bg-(--surface) p-5 shadow-2xl"
      >
        {done ? (
          <>
            <h2 className="text-base font-semibold text-(--text-primary)">{t("Thanks for letting us know")}</h2>
            <p className="text-sm text-(--text-secondary)">
              {t("Our team will review it. The person won't know who reported them.")}
            </p>
            <div className="flex justify-end gap-2">
              {onBlock && target.userId && (
                <button
                  type="button"
                  onClick={() => {
                    onBlock(target.userId!);
                    onClose();
                  }}
                  className="rounded-xl px-4 py-2 text-sm text-red-400 hover:bg-red-500/10"
                >
                  {t("Block them too")}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white"
              >
                {t("Done")}
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <h2 className="flex items-center gap-2 text-base font-semibold text-(--text-primary)">
              <Flag aria-hidden="true" size={18} className="text-red-400" /> {(target.messageId ? t("Report message") : target.postId ? t("Report post") : t("Report user"))}
            </h2>

            <p className="line-clamp-3 rounded-lg bg-(--background) px-3 py-2 text-sm text-(--text-secondary)">
              {target.label}
            </p>

            <fieldset className="space-y-1">
              <legend className="mb-1 text-sm text-(--text-secondary)">{t("What's wrong?")}</legend>
              {REPORT_REASONS.map((item) => (
                <label
                  key={item.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-(--text-primary) hover:bg-(--surface-hover)"
                >
                  <input
                    type="radio"
                    name="reason"
                    value={item.id}
                    checked={reason === item.id}
                    onChange={() => setReason(item.id)}
                    className="accent-(--primary)"
                  />
                  {t(item.label)}
                </label>
              ))}
            </fieldset>

            <textarea
              value={details}
              maxLength={1000}
              rows={3}
              onChange={(event) => setDetails(event.target.value)}
              placeholder={t("Add details (optional)")}
              aria-label={t("Details")}
              className="w-full resize-none rounded-lg border border-(--border) bg-(--background) px-3 py-2 text-sm text-(--text-primary) outline-none focus:border-(--primary)"
            />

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
                disabled={busy || !reason}
                className="rounded-xl bg-red-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {busy ? t("Sending…") : t("Report")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
