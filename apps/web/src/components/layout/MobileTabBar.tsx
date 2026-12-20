"use client";

import { t } from "@/lib/i18n";

/* ============================================================
 * MOBILE TAB BAR
 *
 * Phones only (hidden from md up, where the sidebar has these):
 * Chats, Feed, Reels, Search and Notifications at the bottom of
 * the screen, in thumb reach.
 * ============================================================ */

export type MobileTab = "chats" | "feed" | "reels" | "search" | "notifications";

export interface MobileTabBarProps {
  active: MobileTab | null;
  /** Unread chats. */
  chatBadge?: number;
  /** Friend requests + feed activity. */
  notificationBadge?: number;
  onSelect: (tab: MobileTab) => void;
}

const TABS: { tab: MobileTab; icon: string; label: string }[] = [
  { tab: "chats", icon: "💬", label: "Chats" },
  { tab: "feed", icon: "🏠", label: "Feed" },
  { tab: "reels", icon: "🎬", label: "Reels" },
  { tab: "search", icon: "🔍", label: "Search" },
  { tab: "notifications", icon: "🔔", label: "Notifications" },
];

const badgeText = (count: number) => (count > 99 ? "99+" : String(count));

export function MobileTabBar({ active, chatBadge = 0, notificationBadge = 0, onSelect }: MobileTabBarProps) {
  return (
    <nav
      aria-label={t("Main")}
      className="flex shrink-0 border-t border-(--border) bg-(--surface) md:hidden"
    >
      {TABS.map(({ tab, icon, label }) => {
        const badge = tab === "chats" ? chatBadge : tab === "notifications" ? notificationBadge : 0;
        const current = active === tab;

        return (
          <button
            key={tab}
            type="button"
            onClick={() => onSelect(tab)}
            aria-current={current ? "page" : undefined}
            aria-label={badge > 0 ? `${t(label)} (${badgeText(badge)})` : t(label)}
            className={[
              "relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition",
              current ? "text-(--primary)" : "text-(--text-muted) active:bg-(--surface-hover)",
            ].join(" ")}
          >
            <span aria-hidden="true" className={["text-xl leading-none", current ? "" : "opacity-70 grayscale"].join(" ")}>
              {icon}
            </span>
            <span aria-hidden="true">{t(label)}</span>
            {badge > 0 && (
              <span
                aria-hidden="true"
                className="absolute left-1/2 top-1.5 ml-2 min-w-4.5 rounded-full bg-red-500 px-1 text-center text-[10px] font-bold leading-4.5 text-white"
              >
                {badgeText(badge)}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
