import type { SupabaseClient } from "@supabase/supabase-js";

import { attempt } from "@/lib/attempt";
import { checkBlockedInDirect } from "@/lib/chat/blocks";
import { checkConversationMembership } from "@/lib/chat/membership";
import { resolveMentions } from "@/lib/chat/mentions";
import { MESSAGE_SELECT, type MessageRow } from "@/lib/chat/message-api";
import type { ApiScheduledMessage } from "@/lib/chat/scheduled-shared";
import { notifyNewMessage, previewForPush, schedulePush } from "@/lib/push";

/* ============================================================
 * SCHEDULED MESSAGES (server)
 *
 * A scheduled message waits in scheduled_messages. When its
 * time comes it is claimed (deleted and returned in one step,
 * so two servers never both send it) and saved as a normal
 * message from its sender: realtime shows it, the others get a
 * notification, @mentions work.
 *
 * Nothing runs on a clock: busy endpoints (activity polling,
 * which every open app does each minute) send what is due, at
 * most every 30 s per server; the sender's own app asks when
 * its next one is due.
 * ============================================================ */

export const SCHEDULED_SELECT = "id, conversation_id, sender_id, content, send_at, created_at";

export interface ScheduledRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string;
  send_at: string;
  created_at: string;
}

/** The migration with the table hasn't been run yet. */
const MISSING_TABLE = new Set(["PGRST205", "42P01"]);

export function isMissingScheduledTable(error: { code?: string } | null): boolean {
  return Boolean(error?.code && MISSING_TABLE.has(error.code));
}

export function toApiScheduled(row: ScheduledRow): ApiScheduledMessage {
  return {
    id: row.id,
    text: row.content,
    sendAt: new Date(row.send_at).toISOString(),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export type SendResult =
  | { ok: true; message: MessageRow }
  /** It can't be sent any more (left the chat, blocked): dropped. */
  | { ok: false; kind: "refused"; status: 403; message: string }
  /** Saving failed: worth another try. */
  | { ok: false; kind: "failed"; status: 500; message: string };

/** Save a scheduled message as a normal one, as if sent now. */
export async function deliverScheduled(supabase: SupabaseClient, row: ScheduledRow): Promise<SendResult> {
  const membership = await checkConversationMembership(supabase, row.conversation_id, row.sender_id);

  if (!membership.ok) {
    return membership.status === 403
      ? { ok: false, kind: "refused", status: 403, message: membership.message }
      : { ok: false, kind: "failed", status: 500, message: "Failed to send message" };
  }

  const blocked = await checkBlockedInDirect(supabase, row.conversation_id, row.sender_id);

  if (blocked) {
    return { ok: false, kind: "refused", status: 403, message: blocked };
  }

  const mentions = await resolveMentions(supabase, row.conversation_id, row.content, row.sender_id);

  const { data, error } = await supabase
    .from("messages")
    .insert({
      conversation_id: row.conversation_id,
      sender_id: row.sender_id,
      content: row.content,
      ...(mentions.length > 0 ? { mentions } : {}),
      status: "sent",
    })
    .select(MESSAGE_SELECT)
    .single();

  if (error || !data) {
    console.error("Failed to send scheduled message:", error);
    return { ok: false, kind: "failed", status: 500, message: "Failed to send message" };
  }

  const message = data as MessageRow;

  schedulePush(() =>
    notifyNewMessage(supabase, {
      conversationId: row.conversation_id,
      senderId: row.sender_id,
      preview: previewForPush(message),
      mentions,
    }),
  );

  return { ok: true, message };
}

/** Put a claimed message back so the next check tries again. */
async function putBack(supabase: SupabaseClient, row: ScheduledRow) {
  const { error } = await supabase.from("scheduled_messages").insert(row);

  if (error) {
    console.error("Failed to keep a scheduled message for another try:", error);
  }
}

/**
 * Claim these rows (only the ones still waiting come back) and
 * send them, oldest first. Returns what happened to each.
 */
export async function claimAndDeliver(
  supabase: SupabaseClient,
  claim: () => PromiseLike<{ data: unknown; error: { code?: string } | null }>,
): Promise<{ row: ScheduledRow; result: SendResult }[]> {
  const { data, error } = await claim();

  if (error) {
    if (!isMissingScheduledTable(error)) {
      console.error("Failed to claim scheduled messages:", error);
    }

    return [];
  }

  const rows = ((data ?? []) as ScheduledRow[]).sort(
    (a, b) => Date.parse(a.send_at) - Date.parse(b.send_at),
  );
  const done: { row: ScheduledRow; result: SendResult }[] = [];

  for (const row of rows) {
    // A crash must not lose the message: it is already claimed.
    const result = await attempt(
      () => deliverScheduled(supabase, row),
      (crash): SendResult => {
        console.error("Failed to send scheduled message:", crash);
        return { ok: false, kind: "failed", status: 500, message: "Failed to send message" };
      },
    );

    if (!result.ok && result.kind === "failed") {
      await putBack(supabase, row);
    }

    done.push({ row, result });
  }

  return done;
}

const DUE_BATCH = 20;
const MIN_INTERVAL_MS = 30_000;
let lastRun = 0;

/** Test helper: pretend the last check was at `at` (0: never). */
export function resetDueMessagesTimer(at = 0) {
  lastRun = at;
}

/**
 * Send the scheduled messages whose time has come.
 *
 * - With no `only`: every chat, at most every 30 s per server.
 * - With `only`: just this sender's in this chat, right away
 *   (their app asks when one is due).
 */
export async function sendDueMessages(
  supabase: SupabaseClient,
  { now = Date.now(), only }: { now?: number; only?: { conversationId: string; senderId: string } } = {},
): Promise<number> {
  if (!only) {
    if (now - lastRun < MIN_INTERVAL_MS) {
      return 0;
    }

    lastRun = now;
  }

  const dueBefore = new Date(now).toISOString();
  let query = supabase.from("scheduled_messages").select("id").lte("send_at", dueBefore);

  if (only) {
    query = query.eq("conversation_id", only.conversationId).eq("sender_id", only.senderId);
  }

  const { data: due, error } = await query.order("send_at", { ascending: true }).limit(DUE_BATCH);

  if (error) {
    if (!isMissingScheduledTable(error)) {
      console.error("Failed to load due scheduled messages:", error);
    }

    return 0;
  }

  const ids = ((due ?? []) as { id: string }[]).map((row) => row.id);

  if (ids.length === 0) {
    return 0;
  }

  const done = await claimAndDeliver(supabase, () =>
    supabase.from("scheduled_messages").delete().in("id", ids).lte("send_at", dueBefore).select(SCHEDULED_SELECT),
  );

  return done.filter(({ result }) => result.ok).length;
}
