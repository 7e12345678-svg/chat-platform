"use client";

import { useSyncExternalStore } from "react";

import { createLocalStore } from "@/lib/chat/local-store";

/* ============================================================
 * DRAFTS: text typed in a chat but not sent yet
 *
 * Kept in this browser only, per chat. Private like the chats
 * themselves: clearOfflineData() wipes them on sign-out.
 * ============================================================ */

const store = createLocalStore("chat:drafts");

/** The last value read, so the chat list doesn't parse it once per row. */
let parsed: { raw: string | null; drafts: Map<string, string> } = { raw: null, drafts: new Map() };

function allDrafts(): Map<string, string> {
  const raw = store.get();

  if (raw !== parsed.raw) {
    parsed = { raw, drafts: parseDrafts(raw) };
  }

  return parsed.drafts;
}

function parseDrafts(raw: string | null): Map<string, string> {
  try {
    const entries = Object.entries((JSON.parse(raw ?? "null") ?? {}) as Record<string, unknown>);
    return new Map(entries.filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return new Map();
  }
}

export function readDraft(conversationId: string): string {
  return allDrafts().get(conversationId) ?? "";
}

/** Empty text forgets the draft. */
export function saveDraft(conversationId: string, text: string): void {
  const next = text.trim() ? text : "";

  if (next === readDraft(conversationId)) return;

  const drafts = new Map(allDrafts());
  if (next) drafts.set(conversationId, next);
  else drafts.delete(conversationId);

  store.set(drafts.size > 0 ? JSON.stringify(Object.fromEntries(drafts)) : null);
}

export function clearDrafts(): void {
  store.set(null);
}

/** A chat's draft, kept up to date ("" when there is none). */
export function useDraft(conversationId: string): string {
  return useSyncExternalStore(
    store.subscribe,
    () => readDraft(conversationId),
    () => "",
  );
}
