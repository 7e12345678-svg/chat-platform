"use client";

import { useState } from "react";
import { ChartBar, Check } from "lucide-react";

import type { ApiPoll } from "@/lib/chat/rich";
import { t, tn } from "@/lib/i18n";

export interface PollCardProps {
  poll: ApiPoll;
  isMine: boolean;
  currentUserId?: string;
  /** Group owner may close any poll. */
  canClose: boolean;
  voterName?: (userId: string) => string;
  onVote?: (pollId: string, optionIds: string[]) => Promise<void> | void;
  onClose?: (pollId: string) => Promise<void> | void;
}

/** A poll with live results. Tap an option to vote / change vote. */
export function PollCard({
  poll,
  isMine,
  currentUserId,
  canClose,
  voterName,
  onVote,
  onClose,
}: PollCardProps) {
  const [busy, setBusy] = useState(false);
  const [showVoters, setShowVoters] = useState(false);
  const hasVoted = poll.myVotes.length > 0;
  const showResults = hasVoted || poll.closed;
  const disabled = busy || poll.closed || !onVote;

  const run = async (action: () => Promise<void> | void) => {
    setBusy(true);

    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const toggle = (optionId: string) => {
    if (disabled || !onVote) {
      return;
    }

    const chosen = poll.myVotes.includes(optionId);
    const next = poll.allowMultiple
      ? chosen
        ? poll.myVotes.filter((id) => id !== optionId)
        : [...poll.myVotes, optionId]
      : chosen
        ? []
        : [optionId];

    void run(() => onVote(poll.id, next));
  };

  const muted = isMine ? "text-white/70" : "text-(--text-muted)";

  return (
    <div className="min-w-[220px] max-w-[320px] space-y-2" aria-label={`Poll: ${poll.question}`}>
      <div>
        <p className="text-sm font-semibold break-words">
          <ChartBar aria-hidden="true" size={14} className="mr-1 inline align-[-2px]" />
          {poll.question}
        </p>
        <p className={`text-[11px] ${muted}`}>
          {poll.closed ? `${t("Closed")} · ` : ""}
          {poll.allowMultiple ? t("Choose one or more") : t("Choose one")}
        </p>
      </div>

      <ul className="space-y-1.5">
        {poll.options.map((option) => {
          const chosen = poll.myVotes.includes(option.id);
          const percent = poll.totalVoters > 0 ? Math.round((option.votes / poll.totalVoters) * 100) : 0;

          return (
            <li key={option.id}>
              <button
                type="button"
                role={poll.allowMultiple ? "checkbox" : "radio"}
                aria-checked={chosen}
                disabled={disabled}
                onClick={() => toggle(option.id)}
                className={[
                  "relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-sm transition",
                  isMine ? "border-white/30" : "border-(--border)",
                  disabled ? "cursor-default" : isMine ? "hover:bg-white/10" : "hover:bg-(--surface-hover)",
                ].join(" ")}
              >
                {showResults && (
                  <span
                    aria-hidden
                    className={[
                      "absolute inset-y-0 left-0 transition-all",
                      isMine ? "bg-white/20" : "bg-(--primary)/15",
                    ].join(" ")}
                    style={{ inlineSize: `${percent}%` }}
                  />
                )}
                <span className="relative flex items-center gap-2">
                  <span
                    aria-hidden
                    className={[
                      "flex h-4 w-4 shrink-0 items-center justify-center border text-[10px]",
                      poll.allowMultiple ? "rounded" : "rounded-full",
                      isMine ? "border-white/70" : "border-(--text-muted)",
                    ].join(" ")}
                  >
                    {chosen && <Check aria-hidden="true" size={12} strokeWidth={3} />}
                  </span>
                  <span className="min-w-0 flex-1 break-words">{option.text}</span>
                  {showResults && (
                    <span className={`shrink-0 text-xs ${muted}`}>
                      {percent}% · {option.votes}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] ${muted}`}>
        <span>
          {tn(poll.totalVoters, "{n} vote", "{n} votes")}
        </span>

        {poll.totalVoters > 0 && voterName && (
          <button type="button" onClick={() => setShowVoters((value) => !value)} className="underline">
            {showVoters ? t("Hide voters") : t("Show voters")}
          </button>
        )}

        {!poll.closed && onClose && (canClose || poll.createdBy === currentUserId) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => onClose(poll.id))}
            className="underline"
          >
            {t("Close poll")}
          </button>
        )}
      </div>

      {showVoters && voterName && (
        <ul className={`space-y-0.5 text-[11px] ${muted}`}>
          {poll.options
            .filter((option) => option.voterIds.length > 0)
            .map((option) => (
              <li key={option.id} className="break-words">
                <span className="font-semibold">{option.text}:</span>{" "}
                {option.voterIds.map(voterName).join(", ")}
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
