"use client";

import { useEffect, useMemo, useState } from "react";

import { PhotoEditor } from "@/components/media/PhotoEditor";

import { STORY_BACKGROUNDS, type StoryBackground } from "@/lib/stories";
import { t } from "@/lib/i18n";

import { STORY_BACKGROUND_CLASSES } from "./storyStyles";

export interface CreateStoryDialogProps {
  open: boolean;
  onClose: () => void;
  /** Resolves to an error message, or null when posted. */
  onCreate: (
    story: { kind: "text"; text: string; background: StoryBackground } | { kind: "image"; file: File; caption: string },
  ) => Promise<string | null>;
}

const MAX_BYTES = 10 * 1024 * 1024;

export function CreateStoryDialog(props: CreateStoryDialogProps) {
  if (!props.open) {
    return null;
  }

  return <CreateStoryContent {...props} />;
}

function CreateStoryContent({ onClose, onCreate }: CreateStoryDialogProps) {
  const [mode, setMode] = useState<"text" | "image">("text");
  const [text, setText] = useState("");
  const [background, setBackground] = useState<StoryBackground>("indigo");
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const canPost = mode === "text" ? text.trim().length > 0 : file !== null;

  const handleFile = (selected: File | undefined) => {
    setError(null);

    if (!selected) return;

    if (!selected.type.startsWith("image/")) {
      setError(t("Choose a photo (JPG, PNG, WebP or GIF)"));
      return;
    }

    if (selected.size > MAX_BYTES) {
      setError(t("Photos can be at most 10 MB"));
      return;
    }

    setFile(selected);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (!canPost || busy) return;

    setBusy(true);
    setError(null);

    const failure = await onCreate(
      mode === "text"
        ? { kind: "text", text: text.trim(), background }
        : { kind: "image", file: file!, caption: caption.trim() },
    );

    setBusy(false);

    if (failure) {
      setError(failure);
      return;
    }

    onClose();
  };

  const tabClass = (active: boolean) =>
    [
      "flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition",
      active ? "bg-(--primary) text-white" : "text-(--text-secondary) hover:bg-(--surface-hover)",
    ].join(" ");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t("New story")}
        onSubmit={handleSubmit}
        className="max-h-[90vh] w-full max-w-sm space-y-3 overflow-y-auto rounded-2xl border border-(--border) bg-(--surface) p-4 shadow-2xl"
      >
        <h2 className="text-base font-semibold text-(--text-primary)">{t("New story")}</h2>

        <div className="flex gap-1 rounded-xl bg-(--background) p-1" role="tablist">
          <button type="button" role="tab" aria-selected={mode === "text"} className={tabClass(mode === "text")} onClick={() => setMode("text")}>
            {t("Aa Text")}
          </button>
          <button type="button" role="tab" aria-selected={mode === "image"} className={tabClass(mode === "image")} onClick={() => setMode("image")}>
            📷 Photo
          </button>
        </div>

        {mode === "text" ? (
          <>
            <div className={`flex aspect-[9/14] items-center justify-center rounded-xl p-6 ${STORY_BACKGROUND_CLASSES[background]}`}>
              <textarea
                autoFocus
                value={text}
                maxLength={500}
                onChange={(event) => setText(event.target.value)}
                placeholder={t("Type something…")}
                aria-label={t("Story text")}
                rows={6}
                className="w-full resize-none bg-transparent text-center text-xl font-semibold text-white outline-none placeholder:text-white/60"
              />
            </div>
            <div className="flex justify-center gap-2" role="group" aria-label={t("Background")}>
              {STORY_BACKGROUNDS.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-label={`Background ${key}`}
                  aria-pressed={background === key}
                  onClick={() => setBackground(key)}
                  className={[
                    "h-7 w-7 rounded-full",
                    STORY_BACKGROUND_CLASSES[key],
                    background === key ? "ring-2 ring-white ring-offset-2 ring-offset-(--surface)" : "",
                  ].join(" ")}
                />
              ))}
            </div>
          </>
        ) : (
          <>
            {previewUrl ? (
              <div className="relative overflow-hidden rounded-xl bg-black">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={previewUrl} alt={t("Story preview")} className="max-h-[50vh] w-full object-contain" />
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  aria-label={t("Remove photo")}
                  className="absolute right-2 top-2 rounded-full bg-black/60 px-2 py-1 text-xs text-white"
                >
                  ✕
                </button>
                {file && file.type !== "image/gif" && (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="absolute bottom-2 right-2 rounded-full bg-black/60 px-3 py-1 text-xs font-medium text-white"
                  >
                    ✏️ {t("Edit")}
                  </button>
                )}
              </div>
            ) : (
              <label className="flex aspect-[9/14] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-(--border) text-sm text-(--text-secondary) hover:bg-(--surface-hover)">
                <span className="text-3xl">📷</span>
                {t("Choose a photo")}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  aria-label={t("Story photo")}
                  className="sr-only"
                  onChange={(event) => handleFile(event.target.files?.[0])}
                />
              </label>
            )}
            <input
              value={caption}
              maxLength={500}
              onChange={(event) => setCaption(event.target.value)}
              placeholder={t("Add a caption (optional)")}
              aria-label={t("Caption")}
              className="h-10 w-full rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none focus:border-(--primary)"
            />
          </>
        )}

        <p className="text-xs text-(--text-muted)">{t("Your friends can see it for 24 hours.")}</p>

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            {t("Cancel")}
          </button>
          <button
            type="submit"
            disabled={!canPost || busy}
            className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? t("Posting…") : t("Share story")}
          </button>
        </div>
      </form>

      {editing && file && (
        <PhotoEditor
          file={file}
          onCancel={() => setEditing(false)}
          onDone={(edited) => {
            setFile(edited);
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}
