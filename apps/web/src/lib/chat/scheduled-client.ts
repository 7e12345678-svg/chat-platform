import { attempt } from "@/lib/attempt";
import type { ApiScheduledMessage } from "@/lib/chat/scheduled-shared";
import { t } from "@/lib/i18n";
import type { Message } from "@/components/layout/ChatArea";

/* ============================================================
 * SCHEDULED MESSAGES (browser)
 *
 * Talks to /api/conversations/[id]/scheduled. Every answer is
 * { ok: true, … } or { ok: false, message } with the message
 * already in the reader's language.
 * ============================================================ */

type Failure = { ok: false; message: string };

export function scheduledApiUrl(conversationId: string, scheduledId?: string): string {
  const base = `/api/conversations/${encodeURIComponent(conversationId)}/scheduled`;
  return scheduledId ? `${base}/${encodeURIComponent(scheduledId)}` : base;
}

async function call(url: string, init: RequestInit | undefined, fallback: string) {
  const response = await fetch(url, init);
  const body = (await response.json().catch(() => null)) as { data?: unknown; message?: unknown } | null;

  if (response.ok) {
    return { ok: true as const, status: response.status, data: body?.data };
  }

  const message =
    response.status === 429
      ? t("You scheduled too many messages. Please try again later.")
      : typeof body?.message === "string" && body.message
        ? t(body.message)
        : t(fallback);

  return { ok: false as const, status: response.status, message };
}

const failed = (fallback: string) => (): Failure => ({ ok: false, message: t(fallback) });

/** My waiting messages in this chat, next first. Due ones are sent first. */
export function loadScheduled(conversationId: string): Promise<{ ok: true; items: ApiScheduledMessage[] } | Failure> {
  const fallback = "Could not load scheduled messages";

  return attempt(async () => {
    const result = await call(scheduledApiUrl(conversationId), { cache: "no-store" }, fallback);
    return result.ok
      ? { ok: true as const, items: Array.isArray(result.data) ? (result.data as ApiScheduledMessage[]) : [] }
      : { ok: false as const, message: result.message };
  }, failed(fallback));
}

export function scheduleMessage(
  conversationId: string,
  text: string,
  sendAt: Date,
): Promise<{ ok: true; item: ApiScheduledMessage } | Failure> {
  const fallback = "Could not schedule the message. Please try again.";

  return attempt(async () => {
    const result = await call(
      scheduledApiUrl(conversationId),
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, sendAt: sendAt.toISOString() }) },
      fallback,
    );
    return result.ok
      ? { ok: true as const, item: result.data as ApiScheduledMessage }
      : { ok: false as const, message: result.message };
  }, failed(fallback));
}

/** Already sent or cancelled counts as done: it isn't waiting any more. */
export function cancelScheduled(conversationId: string, scheduledId: string): Promise<{ ok: true } | Failure> {
  const fallback = "Could not cancel the message. Please try again.";

  return attempt(async () => {
    const result = await call(scheduledApiUrl(conversationId, scheduledId), { method: "DELETE" }, fallback);
    return result.ok || result.status === 404 ? { ok: true as const } : { ok: false as const, message: result.message };
  }, failed(fallback));
}

/**
 * Send it now. `gone`: it was already sent or cancelled (or
 * couldn't be sent any more), so it leaves the list either way.
 */
export function sendScheduledNow(
  conversationId: string,
  scheduledId: string,
): Promise<{ ok: true; message: Message } | (Failure & { gone: boolean })> {
  const fallback = "Could not send the message. Please try again.";

  return attempt(
    async () => {
      const result = await call(scheduledApiUrl(conversationId, scheduledId), { method: "POST" }, fallback);
      return result.ok
        ? { ok: true as const, message: result.data as Message }
        : { ok: false as const, message: result.message, gone: result.status === 404 || result.status === 403 };
    },
    () => ({ ...failed(fallback)(), gone: false }),
  );
}
