"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ImagePlus, Loader2, Palette, X } from "lucide-react";

import {
  CHAT_THEMES,
  chatThemeStyle,
  DEFAULT_PHOTO_ACCENT,
  PHOTO_ACCENTS,
  type ChatTheme,
  type ChatThemeId,
} from "@/lib/chat/chat-themes";
import { t } from "@/lib/i18n";
import { shrinkPhoto } from "@/lib/shrink-photo";

/* ============================================================
 * CHAT THEME PICKER (⋮ → Theme)
 *
 * Tapping a theme only changes the preview; Set theme saves it
 * for everyone in the chat. A gallery photo is shrunk here
 * before it is uploaded.
 * ============================================================ */

export type ThemeChoice =
  | { kind: "preset"; theme: ChatThemeId | null }
  | { kind: "photo"; file: File; accent: string };

interface ThemeSheetProps {
  current: ChatTheme | null;
  onClose: () => void;
  /** Resolves to an error message, or null once saved. */
  onSave: (choice: ThemeChoice) => Promise<string | null>;
}

/** Longest side of an uploaded background photo. */
const PHOTO_MAX_SIDE = 1600;
const PHOTO_TYPES = "image/jpeg,image/png,image/webp";

type Selection = ChatThemeId | "photo" | null;

export function ThemeSheet({ current, onClose, onSave }: ThemeSheetProps) {
  const [selected, setSelected] = useState<Selection>(current?.id ?? null);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [accent, setAccent] = useState(DEFAULT_PHOTO_ACCENT);
  const [preparing, setPreparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // The preview photo lives only while the sheet is open.
  useEffect(() => {
    return () => {
      if (photo) URL.revokeObjectURL(photo.url);
    };
  }, [photo]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;

    setPreparing(true);
    setError(null);

    try {
      const small = await shrinkPhoto(file, PHOTO_MAX_SIDE);
      setPhoto({ file: small, url: URL.createObjectURL(small) });
      setSelected("photo");
    } catch {
      setError(t("Could not use this photo"));
    } finally {
      setPreparing(false);
    }
  };

  const previewTheme: ChatTheme | null =
    selected === "photo"
      ? photo
        ? { id: "photo", accent, backgroundUrl: photo.url }
        : current?.id === "photo"
          ? current
          : null
      : selected
        ? { id: selected, accent: null, backgroundUrl: null }
        : null;

  // A photo can only be saved once one was picked here.
  const canSave =
    !saving &&
    !preparing &&
    (selected === "photo" ? Boolean(photo) : selected !== (current?.id ?? null));

  const save = async () => {
    if (!canSave) return;

    setSaving(true);
    setError(null);

    const failure = await onSave(
      selected === "photo" && photo
        ? { kind: "photo", file: photo.file, accent }
        : { kind: "preset", theme: selected === "photo" ? null : selected },
    );

    setSaving(false);

    if (failure) {
      setError(failure);
      return;
    }

    onClose();
  };

  const option = (id: Selection, label: string, background: string) => (
    <button
      key={id ?? "default"}
      type="button"
      role="radio"
      aria-checked={selected === id}
      aria-label={label}
      onClick={() => setSelected(id)}
      className="flex w-16 shrink-0 flex-col items-center gap-1 text-[11px] text-(--text-secondary)"
    >
      <span
        className={[
          "relative flex h-12 w-12 items-center justify-center rounded-full border-2 transition",
          selected === id ? "border-(--text-primary)" : "border-transparent",
        ].join(" ")}
        style={{ background }}
      >
        {selected === id && <Check aria-hidden="true" size={18} className="text-white drop-shadow" />}
      </span>
      <span className="truncate">{label}</span>
    </button>
  );

  return (
    <div
      className="fixed inset-0 z-60 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Theme")}
        className="max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-2xl border border-(--border) bg-(--surface) p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl sm:pb-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold text-(--text-primary)">
            <Palette aria-hidden="true" size={18} className="text-(--primary)" />
            {t("Theme")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={t("Close")}
            className="rounded-md p-1.5 text-(--text-muted) hover:bg-(--surface-hover)"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <p className="text-sm text-(--text-secondary)">{t("Everyone in this chat sees the theme you choose.")}</p>

        <div role="radiogroup" aria-label={t("Theme")} className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {option(null, t("Default"), "var(--background)")}
          {CHAT_THEMES.map((preset) => option(preset.id, t(preset.label), preset.swatch))}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept={PHOTO_TYPES}
          className="hidden"
          onChange={(event) => {
            void pickPhoto(event.target.files?.[0]);
            event.target.value = "";
          }}
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={preparing || saving}
          className={[
            "flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition disabled:opacity-60",
            selected === "photo"
              ? "border-(--primary) text-(--primary)"
              : "border-(--border) text-(--text-primary) hover:bg-(--surface-hover)",
          ].join(" ")}
        >
          {preparing ? <Loader2 aria-hidden="true" size={16} className="animate-spin" /> : <ImagePlus aria-hidden="true" size={16} />}
          {preparing ? t("Preparing photo…") : t("Choose from gallery")}
        </button>

        {/* ---------- preview: two sample bubbles on the chosen look ---------- */}
        <div
          data-testid="theme-preview"
          data-chat-theme={previewTheme?.id}
          style={chatThemeStyle(previewTheme)}
          aria-label={t("Preview")}
          className="space-y-2 overflow-hidden rounded-xl border border-(--border) bg-(--background) p-3 [background:var(--chat-bg,var(--background))]"
        >
          <div className="flex justify-start">
            <span className="max-w-[75%] rounded-2xl rounded-bl-md border border-(--border) bg-[var(--bubble-other,var(--surface))] px-3 py-2 text-sm text-[var(--bubble-other-text,var(--text-primary))]">
              {t("Hi! How are you?")}
            </span>
          </div>
          <div className="flex justify-end">
            <span className="max-w-[75%] rounded-2xl rounded-br-md bg-(--primary) px-3 py-2 text-sm text-white">
              {t("Great, I love this look!")}
            </span>
          </div>
        </div>

        {selected === "photo" && photo && (
          <div role="radiogroup" aria-label={t("Colour of your messages")} className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-(--text-secondary)">{t("Colour of your messages")}</span>
            {PHOTO_ACCENTS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={accent === item.id}
                aria-label={t(item.label)}
                onClick={() => setAccent(item.id)}
                className={[
                  "h-7 w-7 rounded-full border-2 transition",
                  accent === item.id ? "border-(--text-primary)" : "border-transparent",
                ].join(" ")}
                style={{ backgroundColor: item.color }}
              />
            ))}
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-(--danger)">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg px-4 py-2 text-sm font-medium text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            {t("Cancel")}
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!canSave}
            className="flex items-center gap-2 rounded-lg bg-(--primary) px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
          >
            {saving && <Loader2 aria-hidden="true" size={16} className="animate-spin" />}
            {t("Set theme")}
          </button>
        </div>
      </div>
    </div>
  );
}
