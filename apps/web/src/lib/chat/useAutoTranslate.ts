"use client";

import { useEffect, useRef, useState } from "react";

import { loadAutoTranslate, requestTranslations, saveAutoTranslate } from "@/lib/chat/translate-client";
import {
  MAX_TRANSLATE_BATCH,
  needsTranslation,
  sameText,
  type AutoTranslate,
  type TranslateLanguage,
} from "@/lib/chat/translate-shared";
import { isUuid } from "@/lib/profiles/profile";

/* ============================================================
 * AUTO-TRANSLATE IN THE OPEN CHAT (only for me)
 *
 * useAutoTranslateSetting: my setting for the chat, loaded when
 * it opens, and saving a new one.
 *
 * useAutoTranslations: messages from the others, in my language.
 * The newest go first, 20 at a time and one request at a time;
 * new messages and edits are translated as they come. A message
 * whose translation says the same thing (it was in that language
 * already), or that has none, simply shows as it is.
 * ============================================================ */

/** What auto-translate needs to know about a message (the chat's Message fits). */
export interface AutoTranslatable {
  id: string;
  sender: "me" | "other";
  text: string;
  deleted?: boolean;
  poll?: unknown;
  callInfo?: unknown;
  location?: unknown;
  event?: unknown;
  sticker?: string | null;
  gifUrl?: string | null;
}

export type AutoTranslation = { state: "translating" } | { state: "translated"; text: string };

/** Someone else's words, saved on the server (not a sticker, poll, call or place). */
function wanted(message: AutoTranslatable, to: TranslateLanguage): boolean {
  return (
    message.sender === "other" &&
    !message.deleted &&
    !message.poll &&
    !message.callInfo &&
    !message.location &&
    !message.event &&
    !message.sticker &&
    !message.gifUrl &&
    isUuid(message.id) &&
    needsTranslation(message.text, to)
  );
}

/** By message id: the text it was translated from, and what to show (null: the message as it is). */
type Entries = Record<string, { source: string; text: string | null }>;

export function useAutoTranslations(
  conversationId: string,
  messages: AutoTranslatable[],
  setting: AutoTranslate | null,
): (message: AutoTranslatable) => AutoTranslation | null {
  const key = setting ? `${conversationId}|${setting.from ?? ""}|${setting.to}` : null;
  const [done, setDone] = useState<{ key: string; entries: Entries } | null>(null);
  // The chat and languages of the request on its way, and of now.
  const asking = useRef<string | null>(null);
  const current = useRef<string | null>(key);

  useEffect(() => {
    current.current = key;
  }, [key]);

  useEffect(() => {
    if (!setting || !key || asking.current === key) return;

    const finished = done?.key === key ? done.entries : {};
    const batch: AutoTranslatable[] = [];

    for (let index = messages.length - 1; index >= 0 && batch.length < MAX_TRANSLATE_BATCH; index -= 1) {
      const message = messages[index];

      if (wanted(message, setting.to) && finished[message.id]?.source !== message.text) {
        batch.push(message);
      }
    }

    if (batch.length === 0) return;

    asking.current = key;

    void requestTranslations(
      conversationId,
      batch.map((message) => message.id),
      setting,
    ).then((answer) => {
      if (asking.current === key) asking.current = null;
      // Another chat or language by now: this answer is for nobody.
      if (current.current !== key) return;

      setDone((previous) => {
        const entries: Entries = { ...(previous?.key === key ? previous.entries : {}) };

        for (const message of batch) {
          const text = answer.ok ? answer.translations.get(message.id) : undefined;
          entries[message.id] = { source: message.text, text: text && !sameText(text, message.text) ? text : null };
        }

        return { key, entries };
      });
    });
  }, [conversationId, key, setting, messages, done]);

  const entries = key && done?.key === key ? done.entries : {};

  return (message) => {
    if (!setting || !wanted(message, setting.to)) return null;

    const entry = entries[message.id];

    if (!entry || entry.source !== message.text) return { state: "translating" };
    return entry.text ? { state: "translated", text: entry.text } : null;
  };
}

export interface AutoTranslateSetting {
  /** null: off (or not loaded yet). */
  setting: AutoTranslate | null;
  /** Turn on or change (a setting) or off (null): an error to show, or null. */
  save: (next: AutoTranslate | null) => Promise<string | null>;
}

export function useAutoTranslateSetting(conversationId: string, enabled: boolean): AutoTranslateSetting {
  // By chat, so an answer for one chat never shows in another.
  const [saved, setSaved] = useState<Record<string, AutoTranslate | null>>({});
  const setting = enabled ? (saved[conversationId] ?? null) : null;

  useEffect(() => {
    if (!enabled || !conversationId) return;
    let cancelled = false;

    void loadAutoTranslate(conversationId).then((answer) => {
      if (!cancelled && answer.ok) setSaved((all) => ({ ...all, [conversationId]: answer.setting }));
    });

    return () => {
      cancelled = true;
    };
  }, [conversationId, enabled]);

  const save = async (next: AutoTranslate | null) => {
    const answer = await saveAutoTranslate(conversationId, next);

    if (!answer.ok) return answer.message;

    setSaved((all) => ({ ...all, [conversationId]: answer.setting }));
    return null;
  };

  return { setting, save };
}
