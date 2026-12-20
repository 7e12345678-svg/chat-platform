"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { t } from "@/lib/i18n";

export interface ViewerImage {
  id: string;
  url: string;
  /** e.g. "Dara · 3:15 PM" */
  caption?: string;
}

export interface ImageViewerProps {
  images: ViewerImage[];
  /** Image to open on (message id). null = closed. */
  startId: string | null;
  onClose: () => void;
}

/**
 * Full-screen photo viewer: ← / → (buttons or keys) moves
 * between the conversation's photos, Esc closes.
 */
export function ImageViewer({ images, startId, onClose }: ImageViewerProps) {
  // Closed, or the photo is not in this conversation.
  if (!startId || !images.some((image) => image.id === startId)) {
    return null;
  }

  return (
    <ImageViewerContent
      // Restart at the clicked photo each time.
      key={startId}
      images={images}
      startId={startId}
      onClose={onClose}
    />
  );
}

function ImageViewerContent({
  images,
  startId,
  onClose,
}: ImageViewerProps & { startId: string }) {
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      images.findIndex((image) => image.id === startId),
    ),
  );

  const safeIndex = Math.min(index, images.length - 1);
  const image = images[safeIndex];
  const hasPrevious = safeIndex > 0;
  const hasNext = safeIndex < images.length - 1;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      } else if (event.key === "ArrowLeft") {
        setIndex((current) => Math.max(0, current - 1));
      } else if (event.key === "ArrowRight") {
        setIndex((current) => Math.min(images.length - 1, current + 1));
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [images.length, onClose]);

  if (!image) {
    return null;
  }

  const navButton =
    "absolute top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-2xl text-white transition hover:bg-black/80 disabled:opacity-0";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Photo viewer")}
      className="fixed inset-0 z-200 flex flex-col bg-black/90 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex shrink-0 items-center justify-between px-4 py-3 text-sm text-white/80"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="tabular-nums">
          {safeIndex + 1} / {images.length}
          {image.caption ? ` · ${image.caption}` : ""}
        </span>

        <div className="flex items-center gap-2">
          <a
            href={image.url}
            download
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-lg px-3 py-1.5 hover:bg-white/10"
          >
            {t("Download")}
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close photo viewer")}
            className="flex h-9 w-9 items-center justify-center rounded-full text-2xl hover:bg-white/10"
          >
            <X aria-hidden="true" size={22} />
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-14 pb-6">
        <button
          type="button"
          aria-label={t("Previous photo")}
          disabled={!hasPrevious}
          onClick={(event) => {
            event.stopPropagation();
            setIndex(safeIndex - 1);
          }}
          className={`${navButton} left-3`}
        >
          ‹
        </button>

        {/* User upload of unknown size. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={image.url}
          alt={image.caption ?? t("Shared photo")}
          className="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
          onClick={(event) => event.stopPropagation()}
        />

        <button
          type="button"
          aria-label={t("Next photo")}
          disabled={!hasNext}
          onClick={(event) => {
            event.stopPropagation();
            setIndex(safeIndex + 1);
          }}
          className={`${navButton} right-3`}
        >
          ›
        </button>
      </div>
    </div>
  );
}
