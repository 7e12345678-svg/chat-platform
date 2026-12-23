"use client";

import { useEffect, useState } from "react";

import {
  cancelScheduled,
  loadScheduled,
  scheduleMessage,
  sendScheduledNow,
} from "@/lib/chat/scheduled-client";
import { sortScheduled, type ApiScheduledMessage } from "@/lib/chat/scheduled-shared";

/* ============================================================
 * MY SCHEDULED MESSAGES IN THE OPEN CHAT
 *
 * Loads the list when the chat opens, and asks again when the
 * next one is due: the server sends it then, and it shows up in
 * the chat like any new message. Timers sleep in a hidden tab,
 * so it also asks when the app comes back.
 *
 * Each action resolves to an error to show, or null.
 * ============================================================ */

/** setTimeout can't wait longer than ~24.8 days. */
const MAX_WAIT_MS = 2_147_000_000;
/** A little after the time, so the server sees it as due. */
const DUE_MARGIN_MS = 1_000;

export interface ScheduledMessages {
  items: ApiScheduledMessage[];
  schedule: (text: string, sendAt: Date) => Promise<string | null>;
  cancel: (id: string) => Promise<string | null>;
  sendNow: (id: string) => Promise<string | null>;
}

export function useScheduledMessages(conversationId: string, enabled: boolean): ScheduledMessages {
  const [list, setList] = useState<{ conversationId: string; items: ApiScheduledMessage[] } | null>(null);
  const [reloads, setReloads] = useState(0);

  // Only this chat's list (a moment ago it may have been another chat's).
  const items = enabled && list?.conversationId === conversationId ? list.items : [];
  const next = items[0]?.sendAt;

  useEffect(() => {
    if (!enabled || !conversationId) return;
    let cancelled = false;

    void loadScheduled(conversationId).then((answer) => {
      if (!cancelled && answer.ok) setList({ conversationId, items: sortScheduled(answer.items) });
    });

    return () => {
      cancelled = true;
    };
  }, [conversationId, enabled, reloads]);

  // When the next one is due: ask again (the server sends it).
  useEffect(() => {
    if (!next) return;

    const wait = Math.min(Math.max(Date.parse(next) - Date.now() + DUE_MARGIN_MS, DUE_MARGIN_MS), MAX_WAIT_MS);
    const timer = window.setTimeout(() => setReloads((count) => count + 1), wait);

    return () => window.clearTimeout(timer);
  }, [next]);

  // Back from the background: timers may not have run.
  useEffect(() => {
    if (!enabled) return;

    const onVisible = () => {
      if (!document.hidden) setReloads((count) => count + 1);
    };

    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [enabled]);

  const update = (change: (current: ApiScheduledMessage[]) => ApiScheduledMessage[]) =>
    setList((current) => ({
      conversationId,
      items: change(current?.conversationId === conversationId ? current.items : []),
    }));

  const remove = (id: string) => update((current) => current.filter((item) => item.id !== id));

  const schedule = async (text: string, sendAt: Date) => {
    const answer = await scheduleMessage(conversationId, text, sendAt);
    if (!answer.ok) return answer.message;

    update((current) => sortScheduled([...current.filter((item) => item.id !== answer.item.id), answer.item]));
    return null;
  };

  const cancel = async (id: string) => {
    const answer = await cancelScheduled(conversationId, id);
    if (!answer.ok) return answer.message;

    remove(id);
    return null;
  };

  // The sent message reaches the chat through realtime, like any other.
  const sendNow = async (id: string) => {
    const answer = await sendScheduledNow(conversationId, id);

    if (answer.ok || answer.gone) remove(id);
    return answer.ok ? null : answer.message;
  };

  return { items, schedule, cancel, sendNow };
}
