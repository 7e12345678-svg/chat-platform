"use client";

import { useEffect, useMemo, useState } from "react";
import { Camera, ImagePlus, SlidersHorizontal, X } from "lucide-react";

import { PhotoEditor } from "@/components/media/PhotoEditor";

import {
  MAX_STORY_VIDEO_BYTES,
  MAX_STORY_VIDEO_SECONDS,
  STORY_BACKGROUNDS,
  STORY_VIDEO_TYPES,
  type StoryBackground,
} from "@/lib/stories-shared";
import { readMediaSize } from "@/lib/posts-client";
import { canShrink, shrinkPhoto } from "@/lib/shrink-photo";
import { t } from "@/lib/i18n";

import { STORY_BACKGROUND_CLASSES } from "./storyStyles";

export interface CreateStoryDialogProps {
  open: boolean;
  onClose: () => void;
  /** Resolves to an error message, or null when posted. Videos report upload progress (0–1). */
  onCreate: (
    story:
      | { kind: "text"; text: string; background: StoryBackground }
      | { kind: "image"; file: File; caption: string }
      | { kind: "video"; file: File; caption: string; durationMs: number },
    onProgress?: (fraction: number) => void,
  ) => Promise<string | null>;
}

const MAX_BYTES = 10 * 1024 * 1024;
const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif";
const MEDIA_ACCEPT = `${IMAGE_ACCEPT},${Object.keys(STORY_VIDEO_TYPES).join(",")}`;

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
  /** Video length (ms), set once a video is chosen. */
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  const isVideo = Boolean(file?.type.startsWith("video/"));

  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const canPost = mode === "text" ? text.trim().length > 0 : file !== null;

  const handleFile = async (selected: File | undefined) => {
    setError(null);

    if (!selected) return;

    if (selected.type.startsWith("video/")) {
      if (!STORY_VIDEO_TYPES[selected.type]) {
        setError(t("Videos must be MP4, WebM or MOV"));
        return;
      }

      if (selected.size > MAX_STORY_VIDEO_BYTES) {
        setError(t("Videos can be at most 50 MB"));
        return;
      }

      const info = await readMediaSize(selected);

      if (!info?.duration || !Number.isFinite(info.duration)) {
        setError(t("Couldn't read this video. Try another one."));
        return;
      }

      if (info.duration > MAX_STORY_VIDEO_SECONDS + 0.5) {
        setError(t("Videos can be at most {n} seconds", { n: MAX_STORY_VIDEO_SECONDS }));
        return;
      }

      setDurationMs(Math.max(1, Math.round(Math.min(info.duration, MAX_STORY_VIDEO_SECONDS) * 1000)));
      setFile(selected);
      return;
    }

    if (!selected.type.startsWith("image/")) {
      setError(t("Choose a photo or video"));
      return;
    }

    // Big camera photos get smaller before the upload.
    if (selected.size > MAX_BYTES && !canShrink(selected)) {
      setError(t("Photos can be at most 10 MB"));
      return;
    }

    setDurationMs(null);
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
        : isVideo && durationMs
          ? { kind: "video", file: file!, caption: caption.trim(), durationMs }
          : { kind: "image", file: await shrinkPhoto(file!), caption: caption.trim() },
      (fraction) => setProgress(fraction),
    );

    setBusy(false);
    setProgress(null);

    if (failure) {
      setError(failure);
      return;
    }

    onClose();
  };

  const tabClass = (active: boolean) =>
    [
      "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition",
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
            <Camera aria-hidden="true" size={16} /> {t("Photo/video")}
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
                {isVideo ? (
                  <video
                    src={previewUrl}
                    aria-label={t("Story preview")}
                    autoPlay
                    muted
                    loop
                    playsInline
                    controls
                    className="max-h-[50vh] w-full object-contain"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={previewUrl} alt={t("Story preview")} className="max-h-[50vh] w-full object-contain" />
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setFile(null);
                    setDurationMs(null);
                  }}
                  aria-label={isVideo ? t("Remove video") : t("Remove photo")}
                  className="absolute right-2 top-2 rounded-full bg-black/60 p-1.5 text-white"
                >
                  <X aria-hidden="true" size={14} />
                </button>
                {file && !isVideo && file.type !== "image/gif" && (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-black/60 px-3 py-1 text-xs font-medium text-white"
                  >
                    <SlidersHorizontal aria-hidden="true" size={12} /> {t("Edit")}
                  </button>
                )}
              </div>
            ) : (
              <label className="flex aspect-[9/14] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-(--border) text-sm text-(--text-secondary) hover:bg-(--surface-hover)">
                <ImagePlus aria-hidden="true" size={32} className="text-(--primary)" />
                {t("Choose a photo or video")}
                <span className="text-xs text-(--text-muted)">
                  {t("Videos up to {n} seconds · 50 MB", { n: MAX_STORY_VIDEO_SECONDS })}
                </span>
                <input
                  type="file"
                  accept={MEDIA_ACCEPT}
                  aria-label={t("Story photo or video")}
                  className="sr-only"
                  onChange={(event) => void handleFile(event.target.files?.[0])}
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
            {busy && progress !== null && progress < 1
              ? t("Uploading… {n}%", { n: Math.round(progress * 100) })
              : busy
                ? t("Posting…")
                : t("Share story")}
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
