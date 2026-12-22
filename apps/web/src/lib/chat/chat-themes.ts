import { t } from "@/lib/i18n";
import { ACCENTS } from "@/lib/theme";

/* ============================================================
 * CHAT THEMES: one look per chat, shared by its members
 *
 * Stored on the conversation (theme, theme_accent,
 * theme_background_path). Applied as CSS variables on the chat
 * area only (globals.css [data-chat-theme]), so nothing else in
 * the app changes:
 *   --ct-bg-*          background of the message list
 *   --ct-other-*       others' bubbles (and their text)
 *   --ct-accent        my bubbles, buttons and links in the chat
 * Each has a dark and a light value; the page's mode picks one.
 *
 * A change is announced by a message whose call_info is
 * { event: "theme", theme } (see readChatEvent).
 * ============================================================ */

export const CHAT_THEME_IDS = ["ocean", "sunset", "forest", "berry", "night", "rose", "gold", "mint"] as const;

export type ChatThemeId = (typeof CHAT_THEME_IDS)[number];

export interface ThemeColors {
  /** CSS background of the message list. */
  background: string;
  /** Others' bubbles. */
  other: string;
  otherText: string;
}

export interface ChatThemePreset {
  id: ChatThemeId;
  label: string;
  /** Small round preview in the picker. */
  swatch: string;
  /** My bubbles (white text): dark enough in both modes. */
  accent: string;
  dark: ThemeColors;
  light: ThemeColors;
}

export const CHAT_THEMES: ChatThemePreset[] = [
  {
    id: "ocean",
    label: "Ocean",
    swatch: "linear-gradient(135deg, #0ea5e9, #0e7490)",
    accent: "#0369a1",
    dark: { background: "linear-gradient(160deg, #0b2a3f 0%, #0e4a63 55%, #0a5f6e 100%)", other: "#12324a", otherText: "#e6f4fb" },
    light: { background: "linear-gradient(160deg, #e0f2fe 0%, #bae6fd 60%, #a5f3fc 100%)", other: "#ffffff", otherText: "#0c2a3a" },
  },
  {
    id: "sunset",
    label: "Sunset",
    swatch: "linear-gradient(135deg, #f97316, #db2777)",
    accent: "#c2410c",
    dark: { background: "linear-gradient(160deg, #2b1331 0%, #5a1f3a 50%, #6e3419 100%)", other: "#3a1d33", otherText: "#fdeee6" },
    light: { background: "linear-gradient(160deg, #ffedd5 0%, #fecdd3 55%, #fde68a 100%)", other: "#ffffff", otherText: "#3b1d12" },
  },
  {
    id: "forest",
    label: "Forest",
    swatch: "linear-gradient(135deg, #22c55e, #166534)",
    accent: "#15803d",
    dark: { background: "linear-gradient(160deg, #0d1f17 0%, #143a28 55%, #1f4d2e 100%)", other: "#173326", otherText: "#e7f6ec" },
    light: { background: "linear-gradient(160deg, #dcfce7 0%, #bbf7d0 60%, #d9f99d 100%)", other: "#ffffff", otherText: "#11301d" },
  },
  {
    id: "berry",
    label: "Berry",
    swatch: "linear-gradient(135deg, #a855f7, #be185d)",
    accent: "#9333ea",
    dark: { background: "linear-gradient(160deg, #1e1033 0%, #3b1660 55%, #5b1a5e 100%)", other: "#2c1846", otherText: "#f3e8ff" },
    light: { background: "linear-gradient(160deg, #f3e8ff 0%, #e9d5ff 55%, #fbcfe8 100%)", other: "#ffffff", otherText: "#2e1046" },
  },
  {
    id: "night",
    label: "Night",
    swatch: "linear-gradient(135deg, #1e1b4b, #4f46e5)",
    accent: "#4f46e5",
    dark: { background: "linear-gradient(180deg, #05070d 0%, #0b1226 60%, #16123a 100%)", other: "#141a30", otherText: "#e5e7ff" },
    light: { background: "linear-gradient(180deg, #e0e7ff 0%, #c7d2fe 60%, #ddd6fe 100%)", other: "#ffffff", otherText: "#1e1b4b" },
  },
  {
    id: "rose",
    label: "Rose",
    swatch: "linear-gradient(135deg, #fb7185, #be123c)",
    accent: "#e11d48",
    dark: { background: "linear-gradient(160deg, #2a0f1a 0%, #4a1428 55%, #5e1a33 100%)", other: "#3a1524", otherText: "#ffe4ea" },
    light: { background: "linear-gradient(160deg, #ffe4e6 0%, #fecdd3 60%, #fbcfe8 100%)", other: "#ffffff", otherText: "#4c0519" },
  },
  {
    id: "gold",
    label: "Gold",
    swatch: "linear-gradient(135deg, #facc15, #b45309)",
    accent: "#b45309",
    dark: { background: "linear-gradient(160deg, #1f1706 0%, #3d2c0a 55%, #54390b 100%)", other: "#2e230c", otherText: "#fdf6e3" },
    light: { background: "linear-gradient(160deg, #fef9c3 0%, #fde68a 60%, #fed7aa 100%)", other: "#ffffff", otherText: "#3d2a05" },
  },
  {
    id: "mint",
    label: "Mint",
    swatch: "linear-gradient(135deg, #2dd4bf, #0f766e)",
    accent: "#0f766e",
    dark: { background: "linear-gradient(160deg, #062421 0%, #0b3b36 55%, #0f4f47 100%)", other: "#0f302c", otherText: "#e0fbf6" },
    light: { background: "linear-gradient(160deg, #ccfbf1 0%, #a7f3d0 60%, #d1fae5 100%)", other: "#ffffff", otherText: "#073b35" },
  },
];

export function isChatThemeId(value: unknown): value is ChatThemeId {
  return typeof value === "string" && (CHAT_THEME_IDS as readonly string[]).includes(value);
}

/** Colours for my bubbles on a photo theme (the app's accents). */
export const PHOTO_ACCENTS = ACCENTS;
export const DEFAULT_PHOTO_ACCENT = ACCENTS[0].id;

export function isPhotoAccent(value: unknown): value is string {
  return typeof value === "string" && PHOTO_ACCENTS.some((accent) => accent.id === value);
}

/** A chat's theme as the API hands it out; null = the normal look. */
export interface ChatTheme {
  id: ChatThemeId | "photo";
  /** Photo themes: one of PHOTO_ACCENTS. */
  accent: string | null;
  /** Photo themes: signed URL of the background. */
  backgroundUrl: string | null;
}

/* ---------------- the event message ---------------- */

export interface ChatEvent {
  type: "theme";
  /** The new theme; null = reset. */
  theme: ChatThemeId | "photo" | null;
}

/** Stored in messages.content: the chat list and older apps show it. */
export const THEME_EVENT_PREVIEW = "changed the theme";
export const THEME_RESET_PREVIEW = "reset the theme";

/** messages.call_info of a theme change. */
export function themeEventInfo(theme: ChatThemeId | "photo" | null) {
  return { event: "theme" as const, theme };
}

/** The event in a message's call_info, or null (calls, plain messages). */
export function readChatEvent(callInfo: unknown): ChatEvent | null {
  if (!callInfo || typeof callInfo !== "object") {
    return null;
  }

  const info = callInfo as { event?: unknown; theme?: unknown };

  if (info.event !== "theme") {
    return null;
  }

  return {
    type: "theme",
    theme: info.theme === "photo" || isChatThemeId(info.theme) ? info.theme : null,
  };
}

/** "You changed the theme", "Dara reset the theme". */
export function describeThemeEvent(event: ChatEvent, isMine: boolean, name: string): string {
  if (event.theme === null) {
    return isMine ? t("You reset the theme") : t("{name} reset the theme", { name });
  }

  return isMine ? t("You changed the theme") : t("{name} changed the theme", { name });
}

/* ---------------- CSS variables ---------------- */

/** A URL as a CSS string: quotes and line breaks can't end it. */
function cssUrl(url: string): string {
  return `url("${url.replace(/["\\\n\r]/g, (character) => encodeURIComponent(character))}")`;
}

/** Inline style for the chat area; undefined for the normal look. */
export function chatThemeStyle(theme: ChatTheme | null | undefined): Record<string, string> | undefined {
  if (!theme) {
    return undefined;
  }

  if (theme.id === "photo") {
    const photo = theme.backgroundUrl ? `, ${cssUrl(theme.backgroundUrl)} center / cover no-repeat` : "";
    const accent = PHOTO_ACCENTS.find((item) => item.id === theme.accent) ?? PHOTO_ACCENTS[0];

    return {
      "--ct-bg-dark": `linear-gradient(rgba(0, 0, 0, 0.45), rgba(0, 0, 0, 0.45))${photo}`,
      "--ct-bg-light": `linear-gradient(rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0.55))${photo}`,
      "--ct-other-dark": "var(--surface)",
      "--ct-other-light": "var(--surface)",
      "--ct-other-text-dark": "var(--text-primary)",
      "--ct-other-text-light": "var(--text-primary)",
      "--ct-accent": accent.color,
    };
  }

  const preset = CHAT_THEMES.find((item) => item.id === theme.id);

  if (!preset) {
    return undefined;
  }

  return {
    "--ct-bg-dark": preset.dark.background,
    "--ct-bg-light": preset.light.background,
    "--ct-other-dark": preset.dark.other,
    "--ct-other-light": preset.light.other,
    "--ct-other-text-dark": preset.dark.otherText,
    "--ct-other-text-light": preset.light.otherText,
    "--ct-accent": preset.accent,
  };
}
