"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Film, Images, Plus, X } from "lucide-react";

import {
  GIF_FPS,
  GifTooLargeError,
  MAX_CLIP_SECONDS,
  MAX_PHOTOS,
  MIN_CLIP_SECONDS,
  MIN_PHOTOS,
  PHOTO_SPEEDS,
  makeGif,
  photoFrames,
  videoFrames,
  type PhotoSpeed,
} from "@/lib/chat/gif-maker";
import { t } from "@/lib/i18n";

export interface GifMakerProps {
  open: boolean;
  onClose: () => void;
  /** Keeps the GIF (and sends it when `send`). Resolves to an error message, or null. */
  onSave: (gif: Blob, send: boolean) => Promise<string | null>;
}

interface Picked {
  file: File;
  url: string;
}

const SPEED_LABELS: Record<PhotoSpeed, string> = { fast: "Fast", normal: "Normal", slow: "Slow" };

function formatSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const pick = (file: File): Picked => ({ file, url: URL.createObjectURL(file) });

/** Make a GIF from a short video clip or a few photos. */
export function GifMaker({ open, onClose, onSave }: GifMakerProps) {
  const [video, setVideo] = useState<Picked | null>(null);
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState(0);
  const [length, setLength] = useState(3);
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [speed, setSpeed] = useState<PhotoSpeed>("normal");
  const [result, setResult] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState<"making" | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const previewRef = useRef<HTMLVideoElement | null>(null);

  /* Object URLs live only while shown. */
  const urlsRef = useRef(new Set<string>());
  const track = (url: string) => {
    urlsRef.current.add(url);
    return url;
  };
  const release = (url: string) => {
    URL.revokeObjectURL(url);
    urlsRef.current.delete(url);
  };

  useEffect(() => {
    const urls = urlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  if (!open) {
    return null;
  }

  const reset = () => {
    urlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    urlsRef.current.clear();
    setVideo(null);
    setDuration(0);
    setStart(0);
    setLength(3);
    setPhotos([]);
    setSpeed("normal");
    setResult(null);
    setError(null);
  };

  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const clearResult = () => {
    if (result) release(result.url);
    setResult(null);
  };

  const handleVideo = (files: FileList | null) => {
    const file = files?.[0];

    if (!file) return;

    if (!file.type.startsWith("video/")) {
      setError(t("Choose a video file."));
      return;
    }

    reset();
    const picked = pick(file);
    track(picked.url);
    setVideo(picked);
  };

  const handlePhotos = (files: FileList | null) => {
    const images = Array.from(files ?? []).filter((file) => file.type.startsWith("image/"));

    if (images.length === 0) return;

    clearResult();
    setError(null);

    if (video) {
      release(video.url);
      setVideo(null);
    }

    const room = Math.max(0, MAX_PHOTOS - photos.length);
    const added = images.slice(0, room).map((file) => {
      const picked = pick(file);
      track(picked.url);
      return picked;
    });

    if (images.length > room) {
      setError(t("You can use up to {n} photos.", { n: MAX_PHOTOS }));
    }

    setPhotos([...photos, ...added]);
  };

  const movePhoto = (index: number, by: -1 | 1) => {
    clearResult();
    setPhotos((current) => {
      const target = index + by;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const removePhoto = (index: number) => {
    clearResult();
    release(photos[index].url);
    setPhotos(photos.filter((_, itemIndex) => itemIndex !== index));
  };

  const maxStart = Math.max(0, duration - MIN_CLIP_SECONDS);
  const canMake = !busy && (video ? duration > 0 : photos.length >= MIN_PHOTOS);

  const handleMake = async () => {
    if (!canMake) return;

    setBusy("making");
    setError(null);
    clearResult();

    try {
      const blob = video
        ? await makeGif(videoFrames(video.file, start, length), 1000 / GIF_FPS)
        : await makeGif(
            photoFrames(photos.map((photo) => photo.file)),
            PHOTO_SPEEDS[speed],
          );

      setResult({ blob, url: track(URL.createObjectURL(blob)) });
    } catch (makeError) {
      setError(
        makeError instanceof GifTooLargeError
          ? t("This GIF is too big. Choose a shorter clip or fewer photos.")
          : t("Could not make the GIF. Try another video or other photos."),
      );
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async (send: boolean) => {
    if (!result || busy) return;

    setBusy("saving");
    setError(null);
    const failure = await onSave(result.blob, send);
    setBusy(null);

    if (failure) {
      setError(failure);
      return;
    }

    reset();
    onClose();
  };

  const smallButton =
    "rounded-lg p-1 text-(--text-secondary) transition hover:bg-(--surface-hover) disabled:opacity-30";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Create GIF")}
        className="max-h-[90dvh] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl border border-(--border) bg-(--surface) p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold text-(--text-primary)">
            <Film aria-hidden="true" size={18} className="text-(--primary)" /> {t("Create GIF")}
          </h2>
          <button type="button" onClick={close} aria-label={t("Close")} className={smallButton} disabled={Boolean(busy)}>
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <input
          ref={videoInputRef}
          type="file"
          accept="video/*"
          hidden
          data-testid="gif-video-input"
          onChange={(event) => {
            handleVideo(event.target.files);
            event.target.value = "";
          }}
        />
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          data-testid="gif-photo-input"
          onChange={(event) => {
            handlePhotos(event.target.files);
            event.target.value = "";
          }}
        />

        {result ? (
          <div className="space-y-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={result.url} alt={t("GIF preview")} className="mx-auto max-h-72 rounded-xl" />
            <p className="text-center text-xs text-(--text-muted)">{formatSize(result.blob.size)}</p>
          </div>
        ) : video ? (
          <div className="space-y-3">
            <video
              ref={previewRef}
              src={video.url}
              muted
              playsInline
              aria-label={t("Video")}
              className="mx-auto max-h-60 w-full rounded-xl bg-black object-contain"
              onLoadedMetadata={(event) => {
                const seconds = Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0;
                setDuration(seconds);
                setLength(Math.min(3, MAX_CLIP_SECONDS, Math.max(MIN_CLIP_SECONDS, seconds)));
              }}
              onError={() => setError(t("This video can't be played here. Try another one."))}
            />
            <label className="block text-sm text-(--text-secondary)">
              <span className="flex justify-between">
                <span>{t("Start")}</span>
                <span>{start.toFixed(1)} s</span>
              </span>
              <input
                type="range"
                min={0}
                max={maxStart}
                step={0.1}
                value={Math.min(start, maxStart)}
                disabled={duration === 0}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setStart(value);
                  if (previewRef.current) previewRef.current.currentTime = value;
                }}
                className="w-full accent-(--primary)"
              />
            </label>
            <label className="block text-sm text-(--text-secondary)">
              <span className="flex justify-between">
                <span>{t("Length")}</span>
                <span>{length.toFixed(1)} s</span>
              </span>
              <input
                type="range"
                min={MIN_CLIP_SECONDS}
                max={MAX_CLIP_SECONDS}
                step={0.5}
                value={length}
                onChange={(event) => setLength(Number(event.target.value))}
                className="w-full accent-(--primary)"
              />
            </label>
            <button type="button" onClick={() => videoInputRef.current?.click()} className="text-sm text-(--primary) hover:underline">
              {t("Choose another video")}
            </button>
          </div>
        ) : photos.length > 0 ? (
          <div className="space-y-3">
            <ol className="grid grid-cols-3 gap-2">
              {photos.map((photo, index) => (
                <li key={photo.url} className="relative overflow-hidden rounded-lg border border-(--border)">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo.url} alt={t("Photo {n}", { n: index + 1 })} className="h-20 w-full object-cover" />
                  <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 text-[10px] text-white">{index + 1}</span>
                  <button
                    type="button"
                    aria-label={t("Remove photo {n}", { n: index + 1 })}
                    onClick={() => removePhoto(index)}
                    className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white"
                  >
                    <X aria-hidden="true" size={12} />
                  </button>
                  <div className="flex justify-between bg-(--surface)">
                    <button
                      type="button"
                      aria-label={t("Move photo {n} earlier", { n: index + 1 })}
                      disabled={index === 0}
                      onClick={() => movePhoto(index, -1)}
                      className={smallButton}
                    >
                      <ChevronLeft aria-hidden="true" size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label={t("Move photo {n} later", { n: index + 1 })}
                      disabled={index === photos.length - 1}
                      onClick={() => movePhoto(index, 1)}
                      className={smallButton}
                    >
                      <ChevronRight aria-hidden="true" size={14} />
                    </button>
                  </div>
                </li>
              ))}
              {photos.length < MAX_PHOTOS && (
                <li>
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="flex h-full min-h-20 w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-(--border) text-xs text-(--text-secondary) hover:bg-(--surface-hover)"
                  >
                    <Plus aria-hidden="true" size={16} /> {t("Add photos")}
                  </button>
                </li>
              )}
            </ol>
            {photos.length < MIN_PHOTOS && (
              <p className="text-xs text-(--text-muted)">{t("Choose {min} to {max} photos.", { min: MIN_PHOTOS, max: MAX_PHOTOS })}</p>
            )}
            <div role="radiogroup" aria-label={t("Speed")} className="flex items-center gap-1 text-sm">
              <span className="mr-1 text-(--text-secondary)">{t("Speed")}</span>
              {(Object.keys(PHOTO_SPEEDS) as PhotoSpeed[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={speed === item}
                  onClick={() => {
                    clearResult();
                    setSpeed(item);
                  }}
                  className={[
                    "rounded-lg px-3 py-1 text-xs font-medium transition",
                    speed === item ? "bg-(--primary) text-white" : "text-(--text-secondary) hover:bg-(--surface-hover)",
                  ].join(" ")}
                >
                  {t(SPEED_LABELS[item])}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => videoInputRef.current?.click()}
              className="flex flex-col items-center gap-2 rounded-xl border border-(--border) p-4 text-sm text-(--text-primary) transition hover:bg-(--surface-hover)"
            >
              <Film aria-hidden="true" size={24} className="text-(--primary)" />
              {t("From a video")}
              <span className="text-[11px] text-(--text-muted)">{t("Up to {n} seconds", { n: MAX_CLIP_SECONDS })}</span>
            </button>
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="flex flex-col items-center gap-2 rounded-xl border border-(--border) p-4 text-sm text-(--text-primary) transition hover:bg-(--surface-hover)"
            >
              <Images aria-hidden="true" size={24} className="text-(--primary)" />
              {t("From photos")}
              <span className="text-[11px] text-(--text-muted)">
                {t("{min} to {max} photos", { min: MIN_PHOTOS, max: MAX_PHOTOS })}
              </span>
            </button>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        {(video || photos.length > 0) && (
          <div className="flex flex-wrap justify-end gap-2">
            {result ? (
              <>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={clearResult}
                  className="mr-auto rounded-xl px-4 py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
                >
                  {t("Edit")}
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void handleSave(false)}
                  className="rounded-xl border border-(--border) px-4 py-2 text-sm text-(--text-primary) hover:bg-(--surface-hover) disabled:opacity-50"
                >
                  {t("Save")}
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void handleSave(true)}
                  className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  {busy === "saving" ? t("Saving…") : t("Save and send")}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={!canMake}
                onClick={() => void handleMake()}
                className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === "making" ? t("Making GIF…") : t("Make GIF")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
