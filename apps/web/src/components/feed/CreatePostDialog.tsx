"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { Avatar } from "@/components/ui/Avatar";
import { t } from "@/lib/i18n";
import {
  MAX_CAPTION_LENGTH,
  MAX_POST_MEDIA,
  POST_MEDIA_ACCEPT,
  validatePostFile,
  type ApiPost,
  type PostVisibility,
} from "@/lib/posts-shared";
import { apiRequest, readMediaSize, uploadToSignedUrl } from "@/lib/posts-client";
import { getInitial, type Profile } from "@/lib/profiles/profile";

export interface CreatePostDialogProps {
  open: boolean;
  me: Profile | null;
  /** Open the file picker right away (the "Photo/video" button). */
  pickOnOpen?: boolean;
  onClose: () => void;
  onCreated: (post: ApiPost) => void;
}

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

function CreatePostContent({ me, pickOnOpen, onClose, onCreated }: CreatePostDialogProps) {
  const [caption, setCaption] = useState("");
  const [visibility, setVisibility] = useState<PostVisibility>("friends");
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const busy = progress !== null;
  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  const canShare = (caption.trim().length > 0 || files.length > 0) && !busy;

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
      const problem = validatePostFile(file);

      if (problem) {
        setError(t(problem));
        return;
      }
    }

    if (files.length + picked.length > MAX_POST_MEDIA) {
      setError(t("At most {n} photos or videos", { n: MAX_POST_MEDIA }));
    }

    setFiles((current) => [...current, ...picked].slice(0, MAX_POST_MEDIA));
  };

  const share = async (event: React.FormEvent) => {
    event.preventDefault();

    if (!canShare) return;

    setError(null);
    setProgress(0);

    const fail = (message: string) => {
      setError(message);
      setProgress(null);
    };

    let media: { path: string; width?: number; height?: number }[] = [];

    if (files.length > 0) {
      const prepared = await apiRequest<{ uploads: Upload[] }>(
        "/api/posts/uploads",
        { method: "POST", body: JSON.stringify({ files: files.map((file) => ({ type: file.type, size: file.size })) }) },
        "Could not start the upload",
      );

      if (!prepared.ok) return fail(prepared.message);

      const total = files.reduce((sum, file) => sum + file.size, 0);
      const loaded = files.map(() => 0);

      try {
        const sizes = await Promise.all(files.map(readMediaSize));

        await Promise.all(
          files.map((file, index) =>
            uploadToSignedUrl(prepared.data.uploads[index].signedUrl, file, (fraction) => {
              loaded[index] = fraction * file.size;
              setProgress(loaded.reduce((sum, value) => sum + value, 0) / total);
            }),
          ),
        );

        media = prepared.data.uploads.map((upload, index) => ({
          path: upload.path,
          ...(sizes[index] ?? {}),
        }));
      } catch (uploadError) {
        console.error("Upload failed:", uploadError);
        return fail(t("Upload failed. Check your connection and try again."));
      }
    }

    const created = await apiRequest<ApiPost>(
      "/api/posts",
      { method: "POST", body: JSON.stringify({ caption: caption.trim(), visibility, media }) },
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
        if (event.target === event.currentTarget && !busy) onClose();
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
          <h2 className="text-base font-semibold text-(--text-primary)">{t("Create post")}</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t("Close")}
            className="rounded-md px-2 py-1 text-(--text-muted) hover:bg-(--surface-hover)"
          >
            ✕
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
                <option value="friends">👥 {t("Friends")}</option>
                <option value="public">🌍 {t("Public")}</option>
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
                      <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 text-[11px] text-white">▶ {t("Video")}</span>
                    </>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previews[index]} alt={t("Photo {n}", { n: index + 1 })} className="h-full w-full object-cover" />
                  )}
                  {!busy && (
                    <button
                      type="button"
                      onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
                      aria-label={t("Remove {name}", { name: file.name })}
                      className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-xs text-white"
                    >
                      ✕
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
              <span className="text-3xl">🖼️</span>
              {t("Add photos or videos")}
              <span className="text-xs text-(--text-muted)">{t("Up to 10 · photos 10 MB · videos 50 MB")}</span>
            </button>
          )}

          <input
            ref={inputRef}
            type="file"
            multiple
            accept={POST_MEDIA_ACCEPT}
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
          <div className="flex items-center gap-2">
            {files.length > 0 && files.length < MAX_POST_MEDIA && !busy && (
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="rounded-xl px-3 py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
              >
                ➕ {t("Add more")}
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
                : t("Share")}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
