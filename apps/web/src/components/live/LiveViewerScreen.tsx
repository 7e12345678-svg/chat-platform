"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, Volume2, X } from "lucide-react";

import { useStreamRef } from "@/components/calls/CallOverlay";
import { Avatar } from "@/components/ui/Avatar";
import { t, tn } from "@/lib/i18n";
import { getInitial } from "@/lib/profiles/profile";
import { JOINING_LIVE, LiveViewerController, type LiveViewerSnapshot } from "@/lib/live/viewer-controller";

import { LiveChat } from "./LiveChat";

export interface LiveViewerScreenProps {
  liveId: string;
  onClose: () => void;
  /** Tests pass a fake; the screen makes its own otherwise. */
  controller?: LiveViewerController;
}

/** Watching a friend's live, full screen, with comments and hearts. */
export function LiveViewerScreen({ liveId, onClose, controller: injected }: LiveViewerScreenProps) {
  const [snapshot, setSnapshot] = useState<LiveViewerSnapshot>(() => injected?.current ?? JOINING_LIVE);
  const controllerRef = useRef<LiveViewerController | null>(null);
  const [soundBlocked, setSoundBlocked] = useState(false);

  // Made here, not during render: React may mount twice in development,
  // and a controller that left can't join again.
  useEffect(() => {
    const controller = injected ?? new LiveViewerController();
    controllerRef.current = controller;
    const unsubscribe = controller.subscribe(setSnapshot);
    void controller.join(liveId);

    return () => {
      unsubscribe();
      controller.leave();
      controllerRef.current = null;
    };
  }, [injected, liveId]);

  // The browser refused to play sound without a tap: play muted now,
  // and offer the tap that turns the sound on.
  const videoRef = useStreamRef<HTMLVideoElement>(snapshot.stream, () => setSoundBlocked(true));

  useEffect(() => {
    const video = videoRef.current;
    if (soundBlocked && video?.srcObject) void Promise.resolve(video.play()).catch(() => {});
  }, [soundBlocked, videoRef]);

  const turnOnSound = () => {
    const video = videoRef.current;
    if (!video) return;

    video.muted = false;
    void Promise.resolve(video.play())
      .then(() => setSoundBlocked(false))
      .catch(() => {
        video.muted = true;
      });
  };

  const watching = snapshot.phase === "watching" || snapshot.phase === "reconnecting";
  const host = snapshot.live?.host ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={host ? t("{name}'s live", { name: host.displayName }) : t("Live video")}
      className="fixed inset-0 z-115 flex flex-col bg-black pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-white"
    >
      {snapshot.stream && watching && (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={soundBlocked}
          className="absolute inset-0 h-full w-full object-cover sm:object-contain"
        />
      )}

      {/* Top bar */}
      <div className="relative z-10 flex items-center gap-2 bg-gradient-to-b from-black/60 to-transparent p-3">
        {host && (
          <>
            <Avatar src={host.avatarUrl ?? undefined} alt={host.displayName} fallback={getInitial(host.displayName)} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{host.displayName}</p>
              {snapshot.live?.title && <p className="truncate text-xs text-white/80">{snapshot.live.title}</p>}
            </div>
          </>
        )}
        {watching && (
          <>
            <span className="rounded bg-red-600 px-2 py-0.5 text-xs font-bold tracking-wide">{t("LIVE")}</span>
            <span
              aria-label={tn(snapshot.viewerCount, "{n} viewer", "{n} viewers")}
              className="flex items-center gap-1 rounded bg-black/50 px-2 py-0.5 text-xs"
            >
              <Eye aria-hidden="true" size={14} /> {snapshot.viewerCount}
            </span>
          </>
        )}
        <button
          type="button"
          aria-label={t("Close")}
          onClick={onClose}
          className="ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/40 hover:bg-black/60"
        >
          <X aria-hidden="true" size={22} />
        </button>
      </div>

      <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
        {snapshot.phase === "joining" && <p role="status">{t("Joining…")}</p>}
        {snapshot.phase === "reconnecting" && (
          <p role="status" className="rounded-full bg-black/60 px-3 py-1 text-sm">
            {t("Reconnecting…")}
          </p>
        )}

        {watching && soundBlocked && (
          <button
            type="button"
            onClick={turnOnSound}
            className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black shadow-lg"
          >
            <Volume2 aria-hidden="true" size={16} /> {t("Tap to turn on sound")}
          </button>
        )}

        {snapshot.phase === "ended" && <h2 className="text-xl font-semibold">{t("Live ended")}</h2>}

        {snapshot.error && (
          <p role="alert" className="rounded-xl bg-black/60 px-3 py-2 text-sm text-red-300">
            {t(snapshot.error)}
          </p>
        )}

        {(snapshot.phase === "ended" || snapshot.phase === "error") && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-white px-6 py-2 font-semibold text-black hover:bg-white/90"
          >
            {t("Close")}
          </button>
        )}
      </div>

      {watching && (
        <div className="relative z-10 bg-gradient-to-t from-black/70 to-transparent pb-4 pt-6">
          <LiveChat
            comments={snapshot.comments}
            hearts={snapshot.hearts}
            onComment={(text) => controllerRef.current?.sendComment(text) ?? Promise.resolve(null)}
            onHeart={() => void controllerRef.current?.sendHeart()}
          />
        </div>
      )}
    </div>
  );
}
