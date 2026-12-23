import { attempt } from "@/lib/attempt";
import { t } from "@/lib/i18n";

/* ============================================================
 * TRANSLATE A MESSAGE (browser)
 *
 * Asks POST …/messages/[messageId]/translate. The answer is
 * only shown to me, next to the original; nothing is saved.
 * ============================================================ */

export type TranslationResult = { ok: true; text: string } | { ok: false; message: string };

export function translateApiUrl(conversationId: string, messageId: string): string {
  return `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/translate`;
}

export function requestTranslation(conversationId: string, messageId: string): Promise<TranslationResult> {
  return attempt(
    async (): Promise<TranslationResult> => {
      const response = await fetch(translateApiUrl(conversationId, messageId), { method: "POST" });
      const body = (await response.json().catch(() => null)) as { data?: { text?: unknown }; message?: unknown } | null;
      const text = body?.data?.text;

      if (response.ok && typeof text === "string" && text) {
        return { ok: true, text };
      }

      if (response.status === 429) {
        return { ok: false, message: t("You translated too many messages. Please try again later.") };
      }

      if (response.status === 422) {
        return { ok: false, message: t("This message can't be translated.") };
      }

      return { ok: false, message: t("Could not translate the message. Please try again.") };
    },
    (): TranslationResult => ({ ok: false, message: t("Could not translate the message. Please try again.") }),
  );
}
