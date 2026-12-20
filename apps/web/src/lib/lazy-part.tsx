"use client";

import { useEffect, useState, type ComponentType, type ReactNode } from "react";

import { t } from "@/lib/i18n";

/* ============================================================
 * PARTS THAT DOWNLOAD WHEN THEY ARE NEEDED
 *
 *   const FeedView = lazyPart(() => import("…").then((m) => m.FeedView));
 *   {open && <FeedView … />}     downloads on first use
 *   void FeedView.preload();     or earlier, when there's time
 *
 * Unlike next/dynamic, a preloaded part is there on the first
 * paint (no flash), and a failed download (offline, or a new
 * version was just deployed) offers "Try again" instead of
 * taking the whole app down.
 * ============================================================ */

interface LazyPartOptions<Props> {
  /** Shown while it downloads. Nothing by default. */
  placeholder?: ReactNode;
  /** Adds a Close button when the download failed. */
  onDismiss?: (props: Props) => void;
  /** Nobody asked for it (background work): no message when it fails. */
  quiet?: boolean;
}

export type LazyPart<Props> = ComponentType<Props> & {
  /** Download now. Never rejects: a part that failed tries again when it opens. */
  preload: () => Promise<void>;
};

export function lazyPart<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  { placeholder = null, onDismiss, quiet = false }: LazyPartOptions<Props> = {},
): LazyPart<Props> {
  let loaded: ComponentType<Props> | null = null;
  let pending: Promise<ComponentType<Props>> | null = null;

  const download = () => {
    pending ??= load().then(
      (component) => (loaded = component),
      (error: unknown) => {
        pending = null;
        throw error;
      },
    );
    return pending;
  };

  function Part(props: Props) {
    const [Loaded, setLoaded] = useState(() => loaded);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
      if (Loaded || failed) return;

      let gone = false;

      download().then(
        (component) => {
          if (!gone) setLoaded(() => component);
        },
        (error: unknown) => {
          console.error("Could not load a part of the app:", error);
          if (!gone) setFailed(true);
        },
      );

      return () => {
        gone = true;
      };
    }, [Loaded, failed]);

    if (Loaded) {
      return <Loaded {...props} />;
    }

    if (!failed || quiet) {
      return placeholder;
    }

    const buttonClass = "rounded-lg bg-(--surface-hover) px-3 py-1.5 text-xs font-medium hover:brightness-110";

    return (
      <div
        role="alert"
        className="fixed bottom-6 left-1/2 z-[140] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-xl border border-(--border) bg-(--surface) px-4 py-3 text-sm text-(--text-primary) shadow-2xl"
      >
        <p>{t("Couldn't load this part. Check your connection.")}</p>
        <div className="mt-2 flex justify-end gap-2">
          {onDismiss && (
            <button type="button" onClick={() => onDismiss(props)} className={buttonClass}>
              {t("Close")}
            </button>
          )}
          <button type="button" onClick={() => setFailed(false)} className={buttonClass}>
            {t("Try again")}
          </button>
        </div>
      </div>
    );
  }

  Part.preload = () =>
    download().then(
      () => undefined,
      () => undefined,
    );

  return Part;
}
