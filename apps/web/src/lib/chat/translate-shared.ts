/* ============================================================
 * TRANSLATION LANGUAGES (browser and server)
 *
 * The languages a message can be translated into. Each is named
 * in its own language, so people find theirs whatever language
 * the app itself is in.
 * ============================================================ */

export const TRANSLATE_LANGUAGES = ["km", "en", "fr", "es", "pt-BR"] as const;

export type TranslateLanguage = (typeof TRANSLATE_LANGUAGES)[number];

export const LANGUAGE_LABELS: Record<TranslateLanguage, string> = {
  km: "ខ្មែរ",
  en: "English",
  fr: "Français",
  es: "Español",
  "pt-BR": "Português (Brasil)",
};

export function isTranslateLanguage(value: unknown): value is TranslateLanguage {
  return typeof value === "string" && (TRANSLATE_LANGUAGES as readonly string[]).includes(value);
}

/**
 * Auto-translate in one chat, only for me: messages from the
 * others show in `to`. `from` is a hint about what they write
 * (null: any language); messages in other languages are
 * translated into `to` all the same.
 */
export interface AutoTranslate {
  from: TranslateLanguage | null;
  to: TranslateLanguage;
}

/** Most messages translated in one request (auto-translate). */
export const MAX_TRANSLATE_BATCH = 20;

const KHMER = /[\u1780-\u17ff\u19e0-\u19ff]/g;
const LETTER = /\p{L}/u;
const BARE_LINK = /^https?:\/\/\S+$/i;

/**
 * Whether Claude has anything to do: not for emoji, numbers or a
 * bare link, and not for Khmer when Khmer is wanted. Other
 * languages can't be told apart here, so they always go.
 */
export function needsTranslation(text: string, to: TranslateLanguage): boolean {
  const trimmed = text.trim();

  if (!LETTER.test(trimmed) || BARE_LINK.test(trimmed)) {
    return false;
  }

  return to !== "km" || LETTER.test(trimmed.replace(KHMER, ""));
}

const normalize = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** The translation says what the message says: it was in that language already. */
export function sameText(a: string, b: string): boolean {
  return normalize(a) === normalize(b);
}
