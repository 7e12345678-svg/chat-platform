"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, Clapperboard, FileText, ImagePlus, Play, Plus, Send, SlidersHorizontal, X } from "lucide-react";

import { PhotoEditor } from "@/components/media/PhotoEditor";
import { Avatar } from "@/components/ui/Avatar";
import { t } from "@/lib/i18n";
import {
  MAX_CAPTION_LENGTH,
  MAX_POST_MEDIA,
  MAX_REEL_SECONDS,
  POST_MEDIA_ACCEPT,
  validatePostFile,
  type ApiPost,
  type PostVisibility,
} from "@/lib/posts-shared";
import { apiRequest, capturePoster, readMediaSize, toLocalInputValue, uploadToSignedUrl } from "@/lib/posts-client";
import { getInitial, type Profile } from "@/lib/profiles/profile";
import { canShrink, shrinkPhotos } from "@/lib/shrink-photo";

export interface CreatePostDialogProps {
  open: boolean;
  me: Profile | null;
  /** Open the file picker right away (the "Photo/video" button). */
  pickOnOpen?: boolean;
  /** Start as a reel (one short video). */
  reel?: boolean;
  onClose: () => void;
  onCreated: (post: ApiPost) => void;
}

type PublishMode = "now" | "draft" | "schedule";

/** An hour from now, on a 5-minute mark. */
function defaultScheduleTime(): string {
  const date = new Date(Date.now() + 60 * 60 * 1000);
  date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5, 0, 0);
  return toLocalInputValue(date);
}

/** Photos the editor can change (not GIFs: they would stop moving). */
const isEditablePhoto = (file: File) => file.type.startsWith("image/") && file.type !== "image/gif";

interface Upload {
  path: string;
  signedUrl: string;
}

export function CreatePostDialog(props: CreatePostDialogProps) {
  if (!props.open) {
    return null;
  }

  return <CreatePostContent {...props} />;
}

function CreatePostContent({ me, pickOnOpen, reel = false, onClose, onCreated }: CreatePostDialogProps) {
  const [isReel, setIsReel] = useState(reel);
  const [caption, setCaption] = useState("");
  const [visibility, setVisibility] = useState<PostVisibility>("public");
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<PublishMode>("now");
  const [scheduleAt, setScheduleAt] = useState(defaultScheduleTime);
  const [showOptions, setShowOptions] = useState(false);
  const [earliest] = useState(() => toLocalInputValue(new Date(Date.now() + 5 * 60 * 1000)));
  const [editing, setEditing] = useState<number | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const busy = progress !== null;
  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  const hasContent = caption.trim().length > 0 || files.length > 0;
  const canShare = (isReel ? files.length === 1 : hasContent) && !busy;

  /** Closing with something written: offer to keep it as a draft. */
  const requestClose = () => {
    if (busy) return;
    if (hasContent && canShare) setConfirmClose(true);
    else onClose();
  };

  useEffect(() => {
    return () => previews.forEach((url) => URL.revokeObjectURL(url));
  }, [previews]);

  useEffect(() => {
    if (pickOnOpen) {
      inputRef.current?.click();
    }
  }, [pickOnOpen]);

  const addFiles = (list: FileList | null) => {
    setError(null);

    const picked = [...(list ?? [])];

    for (const file of picked) {
      // Big camera photos get smaller before the upload.
      const problem = canShrink(file) ? null : validatePostFile(file);

      if (problem) {
        setError(t(problem));
        return;
      }
    }

    if (isReel) {
      const video = picked.find((file) => file.type.startsWith("video/"));

      if (!video) {
        setError(t("A reel is one video"));
        return;
      }

      void readMediaSize(video).then((info) => {
        if ((info?.duration ?? 0) > MAX_REEL_SECONDS + 1) {
          setError(t("Reels can be at most {n} seconds", { n: MAX_REEL_SECONDS }));
        } else {
          setFiles([video]);
        }
      });
      return;
    }

    if (files.length + picked.length > MAX_POST_MEDIA) {
      setError(t("At most {n} photos or videos", { n: MAX_POST_MEDIA }));
    }

    setFiles((current) => [...current, ...picked].slice(0, MAX_POST_MEDIA));
  };

  const share = async (event: React.FormEvent | null, publish: PublishMode = mode) => {
    event?.preventDefault();

    if (!canShare) return;

    let scheduledAt: string | undefined;

    if (publish === "schedule") {
      const time = new Date(scheduleAt);

      if (Number.isNaN(time.getTime()) || time.getTime() < Date.now() + 5 * 60 * 1000) {
        setError(t("Pick a time at least 5 minutes from now"));
        return;
      }

      scheduledAt = time.toISOString();
    }

    setConfirmClose(false);
    setError(null);
    setProgress(0);

    const fail = (message: string) => {
      setError(message);
      setProgress(null);
    };

    let media: { path: string; width?: number; height?: number; duration?: number; posterPath?: string }[] = [];

    if (files.length > 0) {
      const ready = await shrinkPhotos(files);
      const problem = ready.map(validatePostFile).find(Boolean);

      if (problem) return fail(t(problem));

      // A still frame for each video, uploaded with it.
      const [infos, posters] = await Promise.all([
        Promise.all(ready.map(readMediaSize)),
        Promise.all(ready.map((file) => (file.type.startsWith("video/") ? capturePoster(file) : Promise.resolve(null)))),
      ]);
      const posterFiles = posters.map((blob) => (blob ? new File([blob], "poster.jpg", { type: "image/jpeg" }) : null));
      const all = [...ready, ...posterFiles.filter((file): file is File => file !== null)];

      const prepared = await apiRequest<{ uploads: Upload[] }>(
        "/api/posts/uploads",
        { method: "POST", body: JSON.stringify({ files: all.map((file) => ({ type: file.type, size: file.size })) }) },
        "Could not start the upload",
      );

      if (!prepared.ok) return fail(prepared.message);

      const total = all.reduce((sum, file) => sum + file.size, 0);
      const loaded = all.map(() => 0);

      try {
        await Promise.all(
          all.map((file, index) =>
            uploadToSignedUrl(prepared.data.uploads[index].signedUrl, file, (fraction) => {
              loaded[index] = fraction * file.size;
              setProgress(loaded.reduce((sum, value) => sum + value, 0) / total);
            }),
          ),
        );
      } catch (uploadError) {
        console.error("Upload failed:", uploadError);
        return fail(t("Upload failed. Check your connection and try again."));
      }

      let nextPoster = files.length;

      media = files.map((_, index) => ({
        path: prepared.data.uploads[index].path,
        ...(infos[index] ?? {}),
        ...(posterFiles[index] ? { posterPath: prepared.data.uploads[nextPoster++].path } : {}),
      }));
    }

    const created = await apiRequest<ApiPost>(
      "/api/posts",
      {
        method: "POST",
        body: JSON.stringify({
          caption: caption.trim(),
          visibility,
          media,
          isReel,
          ...(publish === "now" ? {} : { publish }),
          ...(scheduledAt ? { scheduledAt } : {}),
        }),
      },
      "Failed to share the post",
    );

    if (!created.ok) return fail(created.message);

    onCreated(created.data);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center bg-black/70 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t("Create post")}
        onSubmit={share}
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-(--border) bg-(--surface) shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-(--border) px-4 py-3">
          <h2 className="text-base font-semibold text-(--text-primary)">{isReel ? t("Create reel") : t("Create post")}</h2>
          <div role="tablist" aria-label={t("Post type")} className="ml-auto mr-2 flex gap-1 rounded-lg bg-(--background) p-0.5">
            {[false, true].map((reelTab) => (
              <button
                key={String(reelTab)}
                type="button"
                role="tab"
                aria-selected={isReel === reelTab}
                disabled={busy}
                onClick={() => {
                  setIsReel(reelTab);
                  setFiles([]);
                  setError(null);
                }}
                className={[
                  "flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium",
                  isReel === reelTab ? "bg-(--primary) text-white" : "text-(--text-secondary) hover:bg-(--surface-hover)",
                ].join(" ")}
              >
                {reelTab ? <Clapperboard aria-hidden="true" size={14} /> : <FileText aria-hidden="true" size={14} />}
                {reelTab ? t("Reel") : t("Post")}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={requestClose}
            disabled={busy}
            aria-label={t("Close")}
            className="rounded-md p-1.5 text-(--text-muted) hover:bg-(--surface-hover)"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <div className="flex items-center gap-3">
            <Avatar src={me?.avatarUrl ?? undefined} fallback={getInitial(me?.displayName)} size="md" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-(--text-primary)">{me?.displayName ?? ""}</p>
              <select
                value={visibility}
                onChange={(event) => setVisibility(event.target.value as PostVisibility)}
                aria-label={t("Who can see this")}
                disabled={busy}
                className="mt-0.5 rounded-md border border-(--border) bg-(--background) px-2 py-0.5 text-xs text-(--text-secondary)"
              >
                <option value="public">{t("Public")}</option>
                <option value="friends">{t("Friends")}</option>
              </select>
            </div>
          </div>

          <textarea
            autoFocus={!pickOnOpen}
            value={caption}
            maxLength={MAX_CAPTION_LENGTH}
            onChange={(event) => setCaption(event.target.value)}
            placeholder={t("What's on your mind, {name}?", { name: me?.displayName ?? "" })}
            aria-label={t("Caption")}
            rows={files.length > 0 ? 2 : 4}
            disabled={busy}
            className="w-full resize-none bg-transparent text-base text-(--text-primary) outline-none placeholder:text-(--text-muted)"
          />

          {files.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {files.map((file, index) => (
                <div key={previews[index]} className="relative aspect-square overflow-hidden rounded-lg bg-black">
                  {file.type.startsWith("video/") ? (
                    <>
                      <video src={previews[index]} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                      <span className="absolute bottom-1 left-1 inline-flex items-center gap-1 rounded bg-black/60 px-1.5 text-[11px] text-white">
                        <Play aria-hidden="true" size={10} fill="currentColor" /> {t("Video")}
                      </span>
                    </>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previews[index]} alt={t("Photo {n}", { n: index + 1 })} className="h-full w-full object-cover" />
                  )}
                  {!busy && isEditablePhoto(file) && (
                    <button
                      type="button"
                      onClick={() => setEditing(index)}
                      aria-label={t("Edit {name}", { name: file.name })}
                      className="absolute bottom-1 right-1 flex h-7 items-center gap-1 rounded-full bg-black/70 px-2 text-[11px] font-medium text-white"
                    >
                      <SlidersHorizontal aria-hidden="true" size={12} /> {t("Edit")}
                    </button>
                  )}
                  {!busy && (
                    <button
                      type="button"
                      onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
                      aria-label={t("Remove {name}", { name: file.name })}
                      className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white"
                    >
                      <X aria-hidden="true" size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {files.length === 0 && (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
              className="flex aspect-[16/9] w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-(--border) text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
            >
              {isReel ? <Clapperboard aria-hidden="true" size={32} className="text-(--primary)" /> : <ImagePlus aria-hidden="true" size={32} className="text-(--primary)" />}
              {isReel ? t("Choose a video") : t("Add photos or videos")}
              <span className="text-xs text-(--text-muted)">
                {isReel
                  ? t("One video · up to {n} seconds · 50 MB", { n: MAX_REEL_SECONDS })
                  : t("Up to 10 · photos 10 MB · videos 50 MB")}
              </span>
            </button>
          )}

          <input
            ref={inputRef}
            type="file"
            multiple={!isReel}
            accept={isReel ? "video/mp4,video/webm,video/quicktime" : POST_MEDIA_ACCEPT}
            aria-label={t("Photos or videos")}
            className="sr-only"
            onChange={(event) => {
              addFiles(event.target.files);
              event.target.value = "";
            }}
          />

          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}
        </div>

        <div className="space-y-2 border-t border-(--border) p-4">
          {busy && (
            <div
              role="progressbar"
              aria-label={t("Uploading")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((progress ?? 0) * 100)}
              className="h-1.5 overflow-hidden rounded-full bg-(--background)"
            >
              <div className="h-full bg-(--primary) transition-all" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
            </div>
          )}
          {showOptions && !busy && (
            <fieldset className="space-y-2 rounded-xl border border-(--border) p-3">
              <legend className="px-1 text-xs font-medium text-(--text-muted)">{t("When to share")}</legend>
              {(
                [
                  ["now", t("Share now"), Send],
                  ["schedule", t("Schedule for later"), CalendarClock],
                  ["draft", t("Save as draft"), FileText],
                ] as const
              ).map(([value, label, Icon]) => (
                <label key={value} className="flex items-center gap-2 text-sm text-(--text-primary)">
                  <input type="radio" name="publish" checked={mode === value} onChange={() => setMode(value)} className="accent-(--primary)" />
                  <Icon aria-hidden="true" size={16} className="text-(--text-muted)" />
                  {label}
                </label>
              ))}
              {mode === "schedule" && (
                <input
                  type="datetime-local"
                  value={scheduleAt}
                  min={earliest}
                  onChange={(event) => setScheduleAt(event.target.value)}
                  aria-label={t("Share on")}
                  className="w-full rounded-lg border border-(--border) bg-(--background) px-3 py-2 text-sm text-(--text-primary)"
                />
              )}
            </fieldset>
          )}
          <div className="flex items-center gap-2">
            {!busy && (
              <button
                type="button"
                onClick={() => setShowOptions((open) => !open)}
                aria-expanded={showOptions}
                aria-label={t("Draft or schedule")}
                title={t("Draft or schedule")}
                className={[
                  "rounded-xl p-2 hover:bg-(--surface-hover)",
                  mode === "now" ? "text-(--text-secondary)" : "text-(--primary)",
                ].join(" ")}
              >
                <CalendarClock aria-hidden="true" size={20} />
              </button>
            )}
            {!isReel && files.length > 0 && files.length < MAX_POST_MEDIA && !busy && (
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
              >
                <Plus aria-hidden="true" size={16} /> {t("Add more")}
              </button>
            )}
            <button
              type="submit"
              disabled={!canShare}
              className="ml-auto rounded-xl bg-(--primary) px-5 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy
                ? files.length > 0
                  ? t("Uploading {n}%", { n: Math.round((progress ?? 0) * 100) })
                  : t("Posting…")
                : mode === "draft"
                  ? t("Save draft")
                  : mode === "schedule"
                    ? t("Schedule")
                    : t("Share")}
            </button>
          </div>
        </div>
      </form>

      {confirmClose && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label={t("Save this as a draft?")}
          className="absolute inset-0 z-10 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-xs space-y-3 rounded-2xl border border-(--border) bg-(--surface) p-4 text-center shadow-2xl">
            <p className="text-sm font-semibold text-(--text-primary)">{t("Save this as a draft?")}</p>
            <p className="text-xs text-(--text-secondary)">{t("You can finish and share it later from your profile.")}</p>
            <button
              type="button"
              onClick={() => void share(null, "draft")}
              className="w-full rounded-xl bg-(--primary) py-2 text-sm font-medium text-white"
            >
              {t("Save draft")}
            </button>
            <button type="button" onClick={onClose} className="w-full rounded-xl py-2 text-sm font-medium text-red-400 hover:bg-(--surface-hover)">
              {t("Discard")}
            </button>
            <button
              type="button"
              onClick={() => setConfirmClose(false)}
              className="w-full rounded-xl py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
            >
              {t("Keep editing")}
            </button>
          </div>
        </div>
      )}

      {editing !== null && files[editing] && (
        <PhotoEditor
          file={files[editing]}
          onCancel={() => setEditing(null)}
          onDone={(edited) => {
            setFiles((current) => current.map((file, index) => (index === editing ? edited : file)));
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
