"use client";

import { useRef, useState } from "react";
import { ChevronDown, Heart } from "lucide-react";

import { t } from "@/lib/i18n";
import { POST_REACTIONS, type PostReaction } from "@/lib/posts-shared";

const LABELS: Record<PostReaction, string> = {
  "❤️": "Love",
  "😂": "Haha",
  "😮": "Wow",
  "😢": "Sad",
  "😡": "Angry",
  "👍": "Like",
};

export interface ReactionButtonProps {
  value: PostReaction | null;
  onChange: (reaction: PostReaction | null) => void;
  /** Reels: a round icon button with no text. */
  compact?: boolean;
}

/**
 * Tap: ❤️ (or take back my reaction). Hold, hover or the ▾ opens
 * the picker with all six reactions.
 */
export function ReactionButton({ value, onChange, compact = false }: ReactionButtonProps) {
  const [open, setOpen] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const startHold = () => {
    held.current = false;
    holdTimer.current = setTimeout(() => {
      held.current = true;
      setOpen(true);
    }, 450);
  };

  const endHold = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
  };

  const pick = (reaction: PostReaction) => {
    setOpen(false);
    onChange(value === reaction ? null : reaction);
  };

  return (
    <div
      className={compact ? "relative" : "relative flex flex-1"}
      onMouseEnter={() => {
        if (closeTimer.current) clearTimeout(closeTimer.current);
      }}
      onMouseLeave={() => {
        closeTimer.current = setTimeout(() => setOpen(false), 300);
      }}
    >
      {open && (
        <div
          role="menu"
          aria-label={t("Reactions")}
          className={[
            "absolute bottom-full z-30 mb-2 flex gap-1 rounded-full border border-(--border) bg-(--surface) p-1.5 shadow-xl",
            compact ? "right-0" : "left-0",
          ].join(" ")}
        >
          {POST_REACTIONS.map((reaction) => (
            <button
              key={reaction}
              type="button"
              role="menuitem"
              aria-label={t(LABELS[reaction])}
              title={t(LABELS[reaction])}
              onClick={() => pick(reaction)}
              className={[
                "flex h-9 w-9 items-center justify-center rounded-full text-2xl transition hover:-translate-y-1 hover:scale-125",
                value === reaction ? "bg-(--surface-hover)" : "",
              ].join(" ")}
            >
              {reaction}
            </button>
          ))}
        </div>
      )}

      <button
        type="button"
        aria-pressed={value !== null}
        aria-label={value ? t("Remove reaction") : t("Like")}
        onPointerDown={startHold}
        onPointerUp={endHold}
        onPointerLeave={endHold}
        onContextMenu={(event) => event.preventDefault()}
        onClick={() => {
          if (held.current) {
            held.current = false;
            return;
          }

          setOpen(false);
          onChange(value ? null : "❤️");
        }}
        className={
          compact
            ? "flex h-11 w-11 items-center justify-center rounded-full bg-black/40 text-2xl text-white"
            : [
                "flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium hover:bg-(--surface-hover)",
                value ? "text-red-400" : "text-(--text-secondary)",
              ].join(" ")
        }
      >
        {value ? <span aria-hidden="true">{value}</span> : <Heart aria-hidden="true" size={compact ? 26 : 18} />}
        {!compact && (value ? t(LABELS[value]) : t("Like"))}
      </button>

      {!compact && (
        <button
          type="button"
          aria-label={t("Choose a reaction")}
          onClick={() => setOpen((current) => !current)}
          className="rounded-lg px-1.5 text-xs text-(--text-muted) hover:bg-(--surface-hover)"
        >
          <ChevronDown aria-hidden="true" size={14} />
        </button>
      )}
    </div>
  );
}
