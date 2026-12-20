"use client";

import { useSyncExternalStore } from "react";

/** Tailwind's `md` breakpoint: list and chat side by side. */
const DESKTOP_QUERY = "(min-width: 48rem)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia?.(DESKTOP_QUERY);
  query?.addEventListener?.("change", onChange);
  return () => query?.removeEventListener?.("change", onChange);
}

/**
 * Wide screen (tablet, computer)? Follows rotation and resizing.
 * Use it where hiding with `md:hidden` would still build a whole
 * second screen that nobody sees.
 */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(DESKTOP_QUERY).matches ?? true,
    () => true,
  );
}
