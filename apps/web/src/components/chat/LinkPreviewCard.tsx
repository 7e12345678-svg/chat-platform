"use client";

import { useEffect, useState } from "react";

import type { LinkPreview } from "@/lib/link-preview";

/* One request per URL per page load, shared by all messages. */
const cache = new Map<string, Promise<LinkPreview | null>>();

function loadPreview(url: string): Promise<LinkPreview | null> {
  let pending = cache.get(url);

  if (!pending) {
    pending = fetch(`/api/link-preview?url=${encodeURIComponent(url)}`)
      .then(async (response) => {
        if (!response.ok) {
          // Don't remember rate-limit or server errors.
          if (response.status === 429 || response.status >= 500) cache.delete(url);
          return null;
        }

        const result = await response.json();
        return (result?.data ?? null) as LinkPreview | null;
      })
      .catch(() => {
        cache.delete(url);
        return null;
      });

    cache.set(url, pending);
  }

  return pending;
}

/** Test helper. */
export function clearLinkPreviewCache() {
  cache.clear();
}

export function LinkPreviewCard({ url, isMine }: { url: string; isMine: boolean }) {
  const [state, setState] = useState<{ url: string; preview: LinkPreview | null } | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    let active = true;

    void loadPreview(url).then((preview) => {
      if (active) {
        setState({ url, preview });
      }
    });

    return () => {
      active = false;
    };
  }, [url]);

  const preview = state?.url === url ? state.preview : null;

  if (!preview) {
    return null;
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      onClick={(event) => event.stopPropagation()}
      className={[
        "mt-2 block max-w-[320px] overflow-hidden rounded-xl border transition",
        isMine
          ? "border-white/25 bg-white/10 hover:bg-white/15"
          : "border-(--border) bg-(--background) hover:bg-(--surface-hover)",
      ].join(" ")}
    >
      {preview.imageUrl && !imageFailed && (
        // External image of unknown size: a plain <img>.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={preview.imageUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
          className="max-h-40 w-full object-cover"
        />
      )}
      <span className="block space-y-0.5 px-3 py-2">
        {preview.siteName && (
          <span className={`block truncate text-[11px] uppercase ${isMine ? "text-white/70" : "text-(--text-muted)"}`}>
            {preview.siteName}
          </span>
        )}
        {preview.title && <span className="line-clamp-2 block text-sm font-semibold">{preview.title}</span>}
        {preview.description && (
          <span className={`line-clamp-2 block text-xs ${isMine ? "text-white/80" : "text-(--text-secondary)"}`}>
            {preview.description}
          </span>
        )}
      </span>
    </a>
  );
}
