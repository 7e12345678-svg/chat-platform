import { ChevronRight } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { COMPANION_AVATAR, COMPANION_NAME } from "@/lib/companion/shared";
import { t } from "@/lib/i18n";

/** What a list needs to offer the AI. */
export interface CompanionOffer {
  /** Can it answer, or is it still to come? */
  ready: boolean;
  /** Opens its chat, or the introduction before the first one. */
  onOpen: () => void;
}

/** "Chat with មិត្ត AI": looks like a person's row, and says AI. */
export function CompanionRow({
  ready,
  onOpen,
  disabled = false,
  className = "",
}: CompanionOffer & { disabled?: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={disabled}
      className={`flex w-full items-center gap-3 rounded-lg p-2.5 text-left transition-colors hover:bg-(--surface-hover) disabled:cursor-wait disabled:opacity-60 ${className}`}
    >
      <Avatar src={COMPANION_AVATAR} alt="" />

      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-(--text-primary)">
          {t("Chat with {name}", { name: COMPANION_NAME })}
        </span>
        {ready ? (
          <span className="block truncate text-xs text-(--text-muted)">{t("An AI to chat with, any time")}</span>
        ) : (
          <span className="mt-0.5 inline-block rounded-full bg-(--primary)/15 px-2 py-0.5 text-[11px] font-medium text-(--text-primary)">
            {t("Coming soon")}
          </span>
        )}
      </span>

      <ChevronRight aria-hidden="true" size={18} className="shrink-0 text-(--text-muted)" />
    </button>
  );
}
