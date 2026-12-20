"use client";

import { useState } from "react";

import { t } from "@/lib/i18n";
import type { ApiPostMedia } from "@/lib/posts-shared";
import { mediaAspect } from "@/lib/posts-client";

export interface MediaCarouselProps {
  media: ApiPostMedia[];
  /** Double-click / double-tap on a photo. */
  onDoubleClick?: () => void;
  /** A video started playing (counts a view). */
  onPlay?: () => void;
}

/** Photos and videos of a post, one at a time with arrows and dots. */
export function MediaCarousel({ media, onDoubleClick, onPlay }: MediaCarouselProps) {
  const [index, setIndex] = useState(0);

  if (media.length === 0) {
    return null;
  }

  const current = media[Math.min(index, media.length - 1)];
  // The tallest item sets the frame, so it doesn't jump between slides.
  const aspect = Math.min(...media.map((item) => mediaAspect(item.width, item.height)));
  const go = (next: number) => setIndex((next + media.length) % media.length);

  return (
    <div
      className="relative w-full overflow-hidden bg-black"
      style={{ aspectRatio: String(aspect) }}
      role="group"
      aria-roledescription={t("carousel")}
      aria-label={t("Photo {n} of {total}", { n: index + 1, total: media.length })}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") go(index - 1);
        if (event.key === "ArrowRight") go(index + 1);
      }}
    >
      {current.url ? (
        current.kind === "video" ? (
          <video
            key={current.url}
            src={current.url}
            poster={current.posterUrl ?? undefined}
            controls
            playsInline
            preload="metadata"
            onPlay={onPlay}
            className="h-full w-full object-contain"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={current.url}
            src={current.url}
            alt={t("Photo {n}", { n: index + 1 })}
            loading="lazy"
            onDoubleClick={onDoubleClick}
            className="h-full w-full select-none object-contain"
            draggable={false}
          />
        )
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-white/60">{t("Media unavailable")}</div>
      )}

      {media.length > 1 && (
        <>
          <span className="absolute right-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-xs text-white">
            {index + 1}/{media.length}
          </span>
          <button
            type="button"
            onClick={() => go(index - 1)}
            aria-label={t("Previous")}
            className="absolute left-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70"
          >
            ‹
          </button>
          <button
            type="button"
            onClick={() => go(index + 1)}
            aria-label={t("Next")}
            className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70"
          >
            ›
          </button>
          <div className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">
            {media.map((item, dot) => (
              <span
                key={`${item.url}-${dot}`}
                className={["h-1.5 w-1.5 rounded-full", dot === index ? "bg-white" : "bg-white/40"].join(" ")}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
