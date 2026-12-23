import { attempt } from "@/lib/attempt";
import {
  isTranslateLanguage,
  TRANSLATE_LANGUAGES,
  type AutoTranslate,
  type TranslateLanguage,
} from "@/lib/chat/translate-shared";
import { t } from "@/lib/i18n";

/* ============================================================
 * TRANSLATE MESSAGES (browser)
 *
 * - One message, from its ⋯ menu: POST …/messages/[id]/translate,
 *   shown under the original.
 * - Auto-translate: POST …/translations for up to 20 messages,
 *   with my setting for the chat (…/translations/settings).
 *
 * Translations are only shown to me. The language I picked last
 * in the menu is remembered on this device.
 * ============================================================ */

export type TranslationResult = { ok: true; text: string } | { ok: false; message: string };

export function translateApiUrl(conversationId: string, messageId: string): string {
  return `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/translate`;
}

const chatUrl = (conversationId: string, rest: string) => `/api/conversations/${encodeURIComponent(conversationId)}/${rest}`;

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function requestTranslation(conversationId: string, messageId: string, to: TranslateLanguage): Promise<TranslationResult> {
  return attempt(
    async (): Promise<TranslationResult> => {
      const response = await fetch(translateApiUrl(conversationId, messageId), json("POST", { to }));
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

/** limited: I translated too much lately, so some came back without a translation. */
export type BatchResult = { ok: true; translations: Map<string, string>; limited: boolean } | { ok: false };

/** Auto-translate: these messages of the chat, with my setting. */
export function requestTranslations(conversationId: string, messageIds: string[], setting: AutoTranslate): Promise<BatchResult> {
  return attempt(
    async (): Promise<BatchResult> => {
      const response = await fetch(
        chatUrl(conversationId, "translations"),
        json("POST", { messageIds, to: setting.to, from: setting.from }),
      );
      const body = (await response.json().catch(() => null)) as {
        data?: { translations?: { messageId?: unknown; text?: unknown }[]; limited?: unknown };
      } | null;

      if (!response.ok || !Array.isArray(body?.data?.translations)) {
        return { ok: false };
      }

      const translations = new Map<string, string>();

      for (const item of body.data.translations) {
        if (typeof item?.messageId === "string" && typeof item.text === "string" && item.text) {
          translations.set(item.messageId, item.text);
        }
      }

      return { ok: true, translations, limited: body.data.limited === true };
    },
    (): BatchResult => ({ ok: false }),
  );
}

function readSetting(data: unknown): AutoTranslate | null {
  const value = data as { from?: unknown; to?: unknown } | null;

  if (!value || !isTranslateLanguage(value.to)) return null;

  return { from: isTranslateLanguage(value.from) && value.from !== value.to ? value.from : null, to: value.to };
}

/** My auto-translate for the chat: null when it is off. */
export function loadAutoTranslate(conversationId: string): Promise<{ ok: true; setting: AutoTranslate | null } | { ok: false }> {
  return attempt(
    async () => {
      const response = await fetch(chatUrl(conversationId, "translations/settings"));
      const body = (await response.json().catch(() => null)) as { data?: unknown } | null;

      return response.ok ? { ok: true as const, setting: readSetting(body?.data) } : { ok: false as const };
    },
    () => ({ ok: false as const }),
  );
}

export type SaveAutoTranslateResult = { ok: true; setting: AutoTranslate | null } | { ok: false; message: string };

/** Turn auto-translate on with these languages, or off with null. */
export function saveAutoTranslate(conversationId: string, setting: AutoTranslate | null): Promise<SaveAutoTranslateResult> {
  const failed = (): SaveAutoTranslateResult => ({ ok: false, message: t("Could not change auto-translate. Please try again.") });

  return attempt(async (): Promise<SaveAutoTranslateResult> => {
    const url = chatUrl(conversationId, "translations/settings");
    const response = await fetch(url, setting ? json("PUT", setting) : { method: "DELETE" });
    const body = (await response.json().catch(() => null)) as { data?: unknown } | null;

    if (response.ok) {
      return { ok: true, setting: setting ? (readSetting(body?.data) ?? setting) : null };
    }

    if (response.status === 503) {
      return { ok: false, message: t("Auto-translate isn't ready yet. Please try again later.") };
    }

    return failed();
  }, failed);
}

/* ---------------- the language I picked last ---------------- */

const LAST_LANGUAGE_KEY = "chat:translate-to";

export function rememberTranslateLanguage(language: TranslateLanguage): void {
  try {
    window.localStorage.setItem(LAST_LANGUAGE_KEY, language);
  } catch {
    // Private mode: the menu keeps its usual order.
  }
}

function lastTranslateLanguage(): string | null {
  try {
    return window.localStorage.getItem(LAST_LANGUAGE_KEY);
  } catch {
    return null;
  }
}

/** The ⋯ menu's languages: the one I used last first. */
export function translateMenuLanguages(): TranslateLanguage[] {
  const last = lastTranslateLanguage();

  return isTranslateLanguage(last) ? [last, ...TRANSLATE_LANGUAGES.filter((language) => language !== last)] : [...TRANSLATE_LANGUAGES];
}
