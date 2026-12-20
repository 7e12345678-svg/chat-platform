/* ============================================================
 * THEME: light / dark / system, accent color, text size
 *
 * Saved in localStorage and applied to <html> by THEME_SCRIPT
 * (inlined in the root layout) before the first paint, so the
 * page never flashes the wrong theme.
 * ============================================================ */

export type ThemeMode = "dark" | "light" | "system";
export type FontSize = "sm" | "md" | "lg";

export interface ThemeSettings {
  mode: ThemeMode;
  accent: string;
  fontSize: FontSize;
}

export const ACCENTS: { id: string; label: string; color: string }[] = [
  { id: "indigo", label: "Indigo", color: "#5865f2" },
  { id: "blue", label: "Blue", color: "#2563eb" },
  { id: "teal", label: "Teal", color: "#0d9488" },
  { id: "green", label: "Green", color: "#16a34a" },
  { id: "orange", label: "Orange", color: "#ea580c" },
  { id: "pink", label: "Pink", color: "#db2777" },
  { id: "purple", label: "Purple", color: "#9333ea" },
];

export const FONT_SIZES: Record<FontSize, string> = { sm: "14px", md: "16px", lg: "18px" };

export const DEFAULT_THEME: ThemeSettings = { mode: "dark", accent: "indigo", fontSize: "md" };

export const THEME_STORAGE_KEY = "chat:theme";

export function readThemeSettings(): ThemeSettings {
  try {
    const raw = JSON.parse(window.localStorage.getItem(THEME_STORAGE_KEY) ?? "null");

    return {
      mode: raw?.mode === "light" || raw?.mode === "system" ? raw.mode : "dark",
      accent: ACCENTS.some((item) => item.id === raw?.accent) ? raw.accent : "indigo",
      fontSize: raw?.fontSize === "sm" || raw?.fontSize === "lg" ? raw.fontSize : "md",
    };
  } catch {
    return DEFAULT_THEME;
  }
}

export function resolveMode(mode: ThemeMode): "dark" | "light" {
  if (mode !== "system") return mode;

  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
}

export function applyTheme(settings: ThemeSettings) {
  const root = document.documentElement;
  const accent = ACCENTS.find((item) => item.id === settings.accent) ?? ACCENTS[0];

  root.dataset.theme = resolveMode(settings.mode);
  root.style.setProperty("--primary", accent.color);
  root.style.fontSize = FONT_SIZES[settings.fontSize];
}

export function saveThemeSettings(settings: ThemeSettings) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore (private mode)
  }

  applyTheme(settings);
}

/** Runs before paint (inlined in <head>). Keep in sync with applyTheme. */
export const THEME_SCRIPT = `(function(){try{
var s=JSON.parse(localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)})||"null")||{};
var a=${JSON.stringify(Object.fromEntries(ACCENTS.map((item) => [item.id, item.color])))};
var f=${JSON.stringify(FONT_SIZES)};
var m=s.mode==="light"||s.mode==="system"?s.mode:"dark";
if(m==="system"){m=window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";}
var r=document.documentElement;r.dataset.theme=m;
if(a[s.accent])r.style.setProperty("--primary",a[s.accent]);
if(f[s.fontSize])r.style.fontSize=f[s.fontSize];
if(localStorage.getItem(${JSON.stringify("chat:locale")})==="km")r.lang="km";
}catch(e){}})();`;

/** Follow the OS light/dark switch while mode is "system". Returns a cleanup. */
export function watchSystemTheme(): () => void {
  const query = window.matchMedia?.("(prefers-color-scheme: light)");

  if (!query) {
    return () => undefined;
  }

  const handleChange = () => {
    const settings = readThemeSettings();

    if (settings.mode === "system") {
      applyTheme(settings);
    }
  };

  query.addEventListener?.("change", handleChange);
  return () => query.removeEventListener?.("change", handleChange);
}
