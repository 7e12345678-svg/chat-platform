"use client";

import { useSyncExternalStore } from "react";

import { clearDrafts } from "@/lib/chat/drafts";
import { clearUnsent } from "@/lib/chat/unsent-store";

/* ============================================================
 * OFFLINE
 *
 * The service worker (public/sw.js) keeps the last copy of chats,
 * messages and the feed so they still show without a connection.
 * Those copies, drafts and messages that aren't sent yet belong to
 * the signed-in person: clear them when they sign out.
 * ============================================================ */

/** Cache names used by public/sw.js for personal data. */
const PERSONAL_CACHE_PREFIXES = ["api-", "media-"];

export async function clearOfflineData(): Promise<void> {
  clearDrafts();
  // Not waited for: signing out never hangs on it.
  void clearUnsent();

  if (typeof caches === "undefined") return;

  try {
    const names = await caches.keys();
    await Promise.all(
      names.filter((name) => PERSONAL_CACHE_PREFIXES.some((prefix) => name.startsWith(prefix))).map((name) => caches.delete(name)),
    );
  } catch (error) {
    console.error("Could not clear offline data:", error);
  }
}

function subscribe(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

/** false while the browser says there's no connection. */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}
