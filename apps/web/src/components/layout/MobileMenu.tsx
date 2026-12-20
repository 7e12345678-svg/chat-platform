"use client";

import { useEffect, type MouseEvent, type ReactNode } from "react";

import { t } from "@/lib/i18n";

/* ============================================================
 * MOBILE MENU
 *
 * Phones hide the sidebar (settings, logout, friends, status,
 * groups). This drawer shows it from the left. Tapping any
 * button or link inside closes the drawer.
 * ============================================================ */

interface MobileMenuProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function MobileMenu({ open, onClose, children }: MobileMenuProps) {
  useEffect(() => {
    if (!open) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  // Runs after the button's own handler (bubbling).
  const closeAfterAction = (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button, a")) onClose();
  };

  return (
    <div className="fixed inset-0 z-50 md:hidden">
      <button
        type="button"
        aria-label={t("Close menu")}
        onClick={onClose}
        className="absolute inset-0 bg-black/60"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Menu")}
        onClick={closeAfterAction}
        className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-(--border) bg-(--surface) pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] shadow-2xl"
      >
        {children}
      </div>
    </div>
  );
}
