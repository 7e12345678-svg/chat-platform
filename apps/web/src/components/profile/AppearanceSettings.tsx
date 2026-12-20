"use client";

import { useState } from "react";
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";

import { changeLocale, getLocale, LOCALES, type Locale } from "@/lib/i18n";
import { t } from "@/lib/i18n";
import {
  ACCENTS,
  readThemeSettings,
  saveThemeSettings,
  type FontSize,
  type ThemeMode,
  type ThemeSettings,
} from "@/lib/theme";

const MODES: { id: ThemeMode; label: string; Icon: LucideIcon }[] = [
  { id: "dark", label: "Dark", Icon: Moon },
  { id: "light", label: "Light", Icon: Sun },
  { id: "system", label: "System", Icon: Monitor },
];

const SIZES: { id: FontSize; label: string }[] = [
  { id: "sm", label: "Small" },
  { id: "md", label: "Default" },
  { id: "lg", label: "Large" },
];

const segmentClass = (active: boolean) =>
  [
    "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors",
    active ? "bg-(--primary) text-white" : "text-(--text-secondary) hover:bg-(--surface-hover)",
  ].join(" ");

/** Theme, accent color, text size and language. Saved in this browser. */
export function AppearanceSettings() {
  const [settings, setSettings] = useState<ThemeSettings>(() => readThemeSettings());
  const locale = getLocale();

  const update = (patch: Partial<ThemeSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveThemeSettings(next);
  };

  return (
    <section className="space-y-4 border-t border-(--border) p-5" aria-label={t("Appearance")}>
      <h3 className="text-xs font-semibold uppercase tracking-wider text-(--text-muted)">{t("Appearance")}</h3>

      <div className="space-y-1.5">
        <p className="text-sm text-(--text-secondary)">{t("Theme")}</p>
        <div className="flex gap-1 rounded-xl bg-(--background) p-1" role="radiogroup" aria-label={t("Theme")}>
          {MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              role="radio"
              aria-checked={settings.mode === mode.id}
              onClick={() => update({ mode: mode.id })}
              className={segmentClass(settings.mode === mode.id)}
            >
              <mode.Icon aria-hidden="true" size={14} /> {t(mode.label)}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <p className="text-sm text-(--text-secondary)">{t("Accent color")}</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("Accent color")}>
          {ACCENTS.map((accent) => (
            <button
              key={accent.id}
              type="button"
              role="radio"
              aria-checked={settings.accent === accent.id}
              aria-label={t(accent.label)}
              title={t(accent.label)}
              onClick={() => update({ accent: accent.id })}
              style={{ backgroundColor: accent.color }}
              className={[
                "h-8 w-8 rounded-full transition-transform hover:scale-110",
                settings.accent === accent.id ? "ring-2 ring-(--text-primary) ring-offset-2 ring-offset-(--surface)" : "",
              ].join(" ")}
            />
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <p className="text-sm text-(--text-secondary)">{t("Text size")}</p>
        <div className="flex gap-1 rounded-xl bg-(--background) p-1" role="radiogroup" aria-label={t("Text size")}>
          {SIZES.map((size) => (
            <button
              key={size.id}
              type="button"
              role="radio"
              aria-checked={settings.fontSize === size.id}
              onClick={() => update({ fontSize: size.id })}
              className={segmentClass(settings.fontSize === size.id)}
            >
              {t(size.label)}
            </button>
          ))}
        </div>
      </div>

      <label className="flex items-center justify-between gap-2 text-sm text-(--text-secondary)">
        {t("Language")}
        <select
          value={locale}
          onChange={(event) => changeLocale(event.target.value as Locale)}
          className="rounded-lg border border-(--border) bg-(--background) px-2 py-1.5 text-sm text-(--text-primary)"
        >
          {LOCALES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}
