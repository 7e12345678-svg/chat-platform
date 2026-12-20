"use client";

import { useEffect, useRef, useState } from "react";

import { STICKER_PACKS } from "@/lib/chat/rich";
import { t } from "@/lib/i18n";

interface GifResult {
  id: string;
  url: string;
  previewUrl: string;
  title: string;
}

export interface StickerPickerProps {
  onSendSticker: (sticker: string) => void;
  /** Without it, no GIF tab. */
  onSendGif?: (url: string) => void;
  onClose: () => void;
}

/** Popover with sticker packs and (optional) Tenor GIF search. */
export function StickerPicker({ onSendSticker, onSendGif, onClose }: StickerPickerProps) {
  const [tab, setTab] = useState<"stickers" | "gifs">("stickers");
  const [packId, setPackId] = useState(STICKER_PACKS[0].id);
  const [query, setQuery] = useState("");
  const [gifs, setGifs] = useState<{ query: string; enabled: boolean; results: GifResult[] } | null>(null);
  const [gifError, setGifError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  /* close on outside click / Escape */
  useEffect(() => {
    const handlePointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) onClose();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);

    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  /* GIF search (debounced) */
  useEffect(() => {
    if (tab !== "gifs") {
      return;
    }

    const term = query.trim();
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/gifs?q=${encodeURIComponent(term)}`, { signal: controller.signal })
        .then(async (response) => {
          const result = await response.json().catch(() => null);

          if (!response.ok || !result?.success) {
            setGifError(result?.message ?? t("GIF search is unavailable"));
            return;
          }

          setGifError(null);
          setGifs({ query: term, enabled: result.data.enabled, results: result.data.results });
        })
        .catch((error: unknown) => {
          if ((error as Error)?.name !== "AbortError") setGifError(t("GIF search is unavailable"));
        });
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [tab, query]);

  const pack = STICKER_PACKS.find((item) => item.id === packId) ?? STICKER_PACKS[0];

  const tabClass = (active: boolean) =>
    [
      "rounded-lg px-3 py-1 text-xs font-medium transition",
      active ? "bg-(--primary) text-white" : "text-(--text-secondary) hover:bg-(--surface-hover)",
    ].join(" ");

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label={t("Stickers and GIFs")}
      className="absolute bottom-12 right-0 z-50 w-80 rounded-xl border border-(--border) bg-(--surface) p-2 shadow-xl"
    >
      <div className="mb-2 flex gap-1">
        <button type="button" className={tabClass(tab === "stickers")} onClick={() => setTab("stickers")}>
          {t("Stickers")}
        </button>
        {onSendGif && (
          <button type="button" className={tabClass(tab === "gifs")} onClick={() => setTab("gifs")}>
            {t("GIFs")}
          </button>
        )}
      </div>

      {tab === "stickers" ? (
        <>
          <div className="mb-2 flex gap-1 overflow-x-auto" role="tablist" aria-label={t("Sticker packs")}>
            {STICKER_PACKS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={item.id === pack.id}
                onClick={() => setPackId(item.id)}
                title={item.name}
                className={[
                  "shrink-0 rounded-lg px-2 py-1 text-lg",
                  item.id === pack.id ? "bg-(--surface-hover)" : "opacity-60 hover:opacity-100",
                ].join(" ")}
              >
                {item.stickers[0]}
              </button>
            ))}
          </div>
          <div className="grid max-h-56 grid-cols-4 gap-1 overflow-y-auto">
            {pack.stickers.map((sticker) => (
              <button
                key={sticker}
                type="button"
                aria-label={t("Send sticker {sticker}", { sticker })}
                onClick={() => {
                  onSendSticker(sticker);
                  onClose();
                }}
                className="flex h-16 items-center justify-center rounded-xl text-4xl transition hover:scale-110 hover:bg-(--surface-hover)"
              >
                {sticker}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search GIFs")}
            aria-label={t("Search GIFs")}
            className="mb-2 h-9 w-full rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none focus:border-(--primary)"
          />

          {gifError ? (
            <p className="p-3 text-center text-xs text-red-400">{gifError}</p>
          ) : gifs && !gifs.enabled ? (
            <p className="p-3 text-center text-xs text-(--text-muted)">
              {t("GIF search is not set up on this server.")}
            </p>
          ) : (
            <div className="grid max-h-64 grid-cols-2 gap-1 overflow-y-auto">
              {(gifs?.results ?? []).map((gif) => (
                <button
                  key={gif.id}
                  type="button"
                  aria-label={`Send GIF ${gif.title}`}
                  onClick={() => {
                    onSendGif?.(gif.url);
                    onClose();
                  }}
                  className="overflow-hidden rounded-lg transition hover:opacity-80"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={gif.previewUrl} alt={gif.title} loading="lazy" className="h-24 w-full object-cover" />
                </button>
              ))}
              {gifs && gifs.results.length === 0 && (
                <p className="col-span-2 p-3 text-center text-xs text-(--text-muted)">{t("No GIFs found")}</p>
              )}
            </div>
          )}
          <p className="mt-1 text-right text-[10px] text-(--text-muted)">{t("Powered by Tenor")}</p>
        </>
      )}
    </div>
  );
}
