import { km } from "./km";

/* ============================================================
 * LANGUAGE (English / ខ្មែរ)
 *
 * Strings are written in English in the code and looked up in
 * the Khmer dictionary: t("Send message"). Missing entries fall
 * back to English. {name} placeholders are filled from vars.
 *
 * The chat app renders in the browser only, so the language is
 * read once from localStorage; changing it reloads the page.
 * ============================================================ */

export type Locale = "en" | "km";

export const LOCALES: { id: Locale; label: string }[] = [
  { id: "en", label: "English" },
  { id: "km", label: "ខ្មែរ" },
];

export const LOCALE_STORAGE_KEY = "chat:locale";

function readStoredLocale(): Locale {
  try {
    if (typeof window === "undefined") return "en";
    return window.localStorage.getItem(LOCALE_STORAGE_KEY) === "km" ? "km" : "en";
  } catch {
    return "en";
  }
}

let current: Locale = readStoredLocale();

export function getLocale(): Locale {
  return current;
}

/** For tests. */
export function setLocaleForTests(locale: Locale) {
  current = locale;
}

/** Save the language and reload so every screen uses it. */
export function changeLocale(locale: Locale) {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Private mode: still switch for this page load.
  }

  window.location.reload();
}

export function t(text: string, vars?: Record<string, string | number>): string {
  const template = current === "km" ? (km[text] ?? text) : text;

  if (!vars) {
    return template;
  }

  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match,
  );
}

/** Numbers + plural: tn(3, "{n} vote", "{n} votes"). */
export function tn(count: number, one: string, many: string): string {
  return t(count === 1 ? one : many, { n: count });
}
