"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";

import { STICKER_PACKS } from "@/lib/chat/rich";
import { t } from "@/lib/i18n";

interface GifResult {
  id: string;
  url: string;
  previewUrl: string;
  title: string;
}

interface MyGif {
  id: string;
  url: string;
}

export interface StickerPickerProps {
  onSendSticker: (sticker: string) => void;
  /** Tenor search; without it (and without onSendMyGif), no GIF tab. */
  onSendGif?: (url: string) => void;
  /** Sends one of my own GIFs; without it, no "My GIFs". */
  onSendMyGif?: (gif: { id: string; url: string }) => void;
  /** Opens the GIF maker. */
  onCreateGif?: () => void;
  onClose: () => void;
}

/** Popover with sticker packs, my own GIFs and (optional) Tenor GIF search. */
export function StickerPicker({ onSendSticker, onSendGif, onSendMyGif, onCreateGif, onClose }: StickerPickerProps) {
  const [tab, setTab] = useState<"stickers" | "gifs">("stickers");
  const [packId, setPackId] = useState(STICKER_PACKS[0].id);
  const [query, setQuery] = useState("");
  const [gifs, setGifs] = useState<{ query: string; enabled: boolean; results: GifResult[] } | null>(null);
  const [gifError, setGifError] = useState<string | null>(null);
  const [myGifs, setMyGifs] = useState<MyGif[] | null>(null);
  const [myGifsError, setMyGifsError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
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

  /* my own GIFs */
  useEffect(() => {
    if (tab !== "gifs" || !onSendMyGif) {
      return;
    }

    const controller = new AbortController();

    fetch("/api/gifs/mine", { signal: controller.signal })
      .then(async (response) => {
        const result = await response.json().catch(() => null);

        if (!response.ok || !result?.success) {
          setMyGifsError(t(result?.message ?? "Could not load your GIFs"));
          return;
        }

        setMyGifsError(null);
        setMyGifs(result.data.gifs);
      })
      .catch((error: unknown) => {
        if ((error as Error)?.name !== "AbortError") setMyGifsError(t("Could not load your GIFs"));
      });

    return () => controller.abort();
  }, [tab, onSendMyGif]);

  const deleteMyGif = async (id: string) => {
    setConfirmDelete(null);
    const before = myGifs;
    setMyGifs((current) => current?.filter((gif) => gif.id !== id) ?? null);

    const response = await fetch(`/api/gifs/mine/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);

    if (!response?.ok) {
      setMyGifs(before);
      setMyGifsError(t("Could not delete the GIF"));
    }
  };

  /* GIF search (debounced) */
  useEffect(() => {
    if (tab !== "gifs" || !onSendGif) {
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
  }, [tab, query, onSendGif]);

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
        {(onSendGif || onSendMyGif) && (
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
        <div className="max-h-80 overflow-y-auto">
          {onSendMyGif && (
            <section aria-label={t("My GIFs")} className="mb-2">
              <h3 className="mb-1 px-1 text-xs font-medium text-(--text-secondary)">{t("My GIFs")}</h3>
              {myGifsError && <p className="p-2 text-center text-xs text-red-400">{myGifsError}</p>}
              <div className="grid grid-cols-3 gap-1">
                {onCreateGif && (
                  <button
                    type="button"
                    onClick={onCreateGif}
                    className="flex h-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-(--border) text-xs text-(--text-secondary) transition hover:bg-(--surface-hover)"
                  >
                    <Plus aria-hidden="true" size={18} />
                    {t("Create")}
                  </button>
                )}
                {(myGifs ?? []).map((gif, index) => (
                  <div key={gif.id} className="group relative h-20 overflow-hidden rounded-lg">
                    <button
                      type="button"
                      aria-label={t("Send my GIF {n}", { n: index + 1 })}
                      onClick={() => {
                        onSendMyGif(gif);
                        onClose();
                      }}
                      className="h-full w-full transition hover:opacity-80"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={gif.url} alt="" loading="lazy" className="h-full w-full object-cover" />
                    </button>
                    {confirmDelete === gif.id ? (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/70">
                        <button
                          type="button"
                          onClick={() => void deleteMyGif(gif.id)}
                          className="rounded-md bg-red-500 px-2 py-0.5 text-[11px] font-medium text-white"
                        >
                          {t("Delete")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(null)}
                          className="rounded-md px-2 py-0.5 text-[11px] text-white hover:bg-white/10"
                        >
                          {t("Cancel")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={t("Delete my GIF {n}", { n: index + 1 })}
                        onClick={() => setConfirmDelete(gif.id)}
                        className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white opacity-0 transition group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100"
                      >
                        <Trash2 aria-hidden="true" size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {myGifs && myGifs.length === 0 && (
                <p className="px-1 pt-1 text-[11px] text-(--text-muted)">
                  {t("Make a GIF from a video or photos and it stays here.")}
                </p>
              )}
            </section>
          )}

          {onSendGif && (gifError || gifs?.enabled) && (
            <section aria-label={t("Search GIFs")}>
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
              ) : (
                <div className="grid grid-cols-2 gap-1">
                  {(gifs?.results ?? []).map((gif) => (
                    <button
                      key={gif.id}
                      type="button"
                      aria-label={`Send GIF ${gif.title}`}
                      onClick={() => {
                        onSendGif(gif.url);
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
            </section>
          )}

          {!onSendMyGif && gifs && !gifs.enabled && (
            <p className="p-3 text-center text-xs text-(--text-muted)">
              {t("GIF search is not set up on this server.")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
