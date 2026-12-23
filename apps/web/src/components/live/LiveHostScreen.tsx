"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Eye, Mic, MicOff, PhoneOff, SwitchCamera, Video, VideoOff, X } from "lucide-react";

import { RoundButton, formatCallDuration, useStreamRef } from "@/components/calls/CallOverlay";
import { t, tn } from "@/lib/i18n";
import { IDLE_LIVE_HOST, LiveHostController, type LiveHostSnapshot } from "@/lib/live/host-controller";
import { subscribeToLiveComments } from "@/lib/live/live-comments";
import { MAX_LIVE_TITLE, type ApiLiveComment } from "@/lib/live/shared";

import { LiveChat } from "./LiveChat";

export interface LiveHostScreenProps {
  onClose: () => void;
  /** Tests pass a fake; the screen makes its own otherwise. */
  controller?: LiveHostController;
}

/** Comments kept on the host's screen. */
const MAX_COMMENTS = 100;

/** What the host's friends send while the host is live. */
function useLiveFeed(liveId: string | null) {
  const [feed, setFeed] = useState<{ liveId: string | null; comments: ApiLiveComment[]; hearts: number }>({
    liveId: null,
    comments: [],
    hearts: 0,
  });

  useEffect(() => {
    if (!liveId) return;

    const subscription = subscribeToLiveComments(liveId, (comment) => {
      setFeed((current) => {
        const base = current.liveId === liveId ? current : { liveId, comments: [], hearts: 0 };

        if (comment.kind === "heart") return { ...base, hearts: base.hearts + 1 };
        if (comment.kind !== "comment" || base.comments.some((existing) => existing.id === comment.id)) return base;

        return { ...base, comments: [...base.comments, comment].slice(-MAX_COMMENTS) };
      });
    });

    return () => subscription.unsubscribe();
  }, [liveId]);

  return feed.liveId === liveId ? feed : { liveId, comments: [], hearts: 0 };
}

/**
 * Going live, full screen: the camera preview with a title, then
 * the live itself (time, viewers, comments, controls), then the end.
 */
export function LiveHostScreen({ onClose, controller: injected }: LiveHostScreenProps) {
  const [snapshot, setSnapshot] = useState<LiveHostSnapshot>(() => injected?.current ?? IDLE_LIVE_HOST);
  const controllerRef = useRef<LiveHostController | null>(null);
  const [title, setTitle] = useState("");
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const endTitleId = useId();

  // Made here, not during render: React may mount twice in development,
  // and a disposed controller can't open the camera again.
  useEffect(() => {
    const controller = injected ?? new LiveHostController();
    controllerRef.current = controller;
    const unsubscribe = controller.subscribe(setSnapshot);
    void controller.openPreview();

    return () => {
      unsubscribe();
      controller.dispose();
      controllerRef.current = null;
    };
  }, [injected]);

  const startedAt = snapshot.live?.startedAt ?? null;
  const onAir = snapshot.phase === "live" || snapshot.phase === "reconnecting";

  useEffect(() => {
    if (!startedAt || !onAir) return;

    const intervalId = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(intervalId);
  }, [startedAt, onAir]);

  const feed = useLiveFeed(onAir ? (snapshot.live?.id ?? null) : null);
  const videoRef = useStreamRef<HTMLVideoElement>(snapshot.stream);

  const controller = () => controllerRef.current;
  const elapsed = startedAt ? formatCallDuration((now - Date.parse(startedAt)) / 1000) : "0:00";
  const mirrored = snapshot.facing === "user";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Go live")}
      className="fixed inset-0 z-115 flex flex-col bg-black pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-white"
    >
      {snapshot.stream && snapshot.phase !== "ended" && (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-label={t("Your camera")}
          className={`absolute inset-0 h-full w-full object-cover sm:object-contain ${mirrored ? "-scale-x-100" : ""} ${
            snapshot.cameraOff ? "opacity-0" : ""
          }`}
        />
      )}

      {snapshot.cameraOff && snapshot.stream && snapshot.phase !== "ended" && (
        <div className="absolute inset-0 flex items-center justify-center text-white/60">
          <VideoOff aria-hidden="true" size={48} />
        </div>
      )}

      {/* Top bar */}
      <div className="relative z-10 flex items-center gap-2 p-3">
        {onAir ? (
          <>
            <span className="rounded bg-red-600 px-2 py-0.5 text-xs font-bold tracking-wide">{t("LIVE")}</span>
            <span className="rounded bg-black/50 px-2 py-0.5 text-xs tabular-nums">{elapsed}</span>
            <span
              aria-label={tn(snapshot.viewerCount, "{n} viewer", "{n} viewers")}
              className="flex items-center gap-1 rounded bg-black/50 px-2 py-0.5 text-xs"
            >
              <Eye aria-hidden="true" size={14} /> {snapshot.viewerCount}
            </span>
          </>
        ) : (
          snapshot.phase !== "ended" && (
            <button
              type="button"
              aria-label={t("Close")}
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40 hover:bg-black/60"
            >
              <X aria-hidden="true" size={22} />
            </button>
          )
        )}
      </div>

      <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
        {snapshot.phase === "idle" && <p role="status">{t("Opening camera…")}</p>}
        {snapshot.phase === "reconnecting" && (
          <p role="status" className="rounded-full bg-black/60 px-3 py-1 text-sm">
            {t("Reconnecting…")}
          </p>
        )}
        {onAir && snapshot.warn && (
          <p className="rounded-full bg-amber-500 px-3 py-1 text-sm font-semibold text-black">
            {t("Your live ends in 5 minutes")}
          </p>
        )}
        {onAir && snapshot.recording !== "on" && (
          <p className="rounded-full bg-black/60 px-3 py-1 text-xs">
            {snapshot.recording === "failed"
              ? t("Saving stopped. What was saved so far is kept.")
              : t("This live won't be saved")}
          </p>
        )}

        {snapshot.phase === "ending" && (
          <p role="status" className="flex items-center gap-2">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            {t("Saving your live…")}
          </p>
        )}

        {snapshot.phase === "ended" && (
          <>
            <h2 className="text-xl font-semibold">{t("Your live has ended")}</h2>
            <p className="text-sm text-white/70">
              {snapshot.recording === "on"
                ? t("Saved to your profile for 30 days")
                : snapshot.recording === "failed"
                  ? t("Only part of this live was saved")
                  : t("This live wasn't saved")}
            </p>
          </>
        )}

        {snapshot.error && (
          <p role="alert" className="rounded-xl bg-black/60 px-3 py-2 text-sm text-red-300">
            {t(snapshot.error)}
          </p>
        )}

        {(snapshot.phase === "ended" || (snapshot.phase === "error" && !snapshot.stream)) && (
          <button
            type="button"
            onClick={onClose}
            className="mt-2 rounded-full bg-white px-6 py-2 font-semibold text-black hover:bg-white/90"
          >
            {t("Close")}
          </button>
        )}
      </div>

      {/* Bottom: the title before, comments and controls during */}
      {(snapshot.phase === "preview" || snapshot.phase === "starting") && (
        <form
          className="relative z-10 mx-auto flex w-full max-w-md flex-col gap-3 bg-gradient-to-t from-black/80 to-transparent p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void controller()?.goLive(title.trim());
          }}
        >
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            aria-label={t("Add a title (optional)")}
            placeholder={t("Add a title (optional)")}
            maxLength={MAX_LIVE_TITLE}
            className="rounded-full border border-white/30 bg-black/40 px-4 py-2 text-base text-white placeholder:text-white/60 focus:border-white focus:outline-none"
          />
          <p className="text-center text-xs text-white/70">{t("Your friends can watch. It's saved for 30 days.")}</p>
          <div className="flex items-center justify-center gap-4">
            <RoundButton label={t("Switch camera")} onClick={() => void controller()?.switchCamera()}>
              <SwitchCamera aria-hidden="true" size={24} />
            </RoundButton>
            <button
              type="submit"
              disabled={snapshot.phase === "starting"}
              className="h-14 rounded-full bg-red-600 px-8 font-semibold transition hover:bg-red-700 disabled:opacity-60"
            >
              {snapshot.phase === "starting" ? t("Starting…") : t("Go live")}
            </button>
          </div>
        </form>
      )}

      {onAir && (
        <div className="relative z-10 flex flex-col gap-3 bg-gradient-to-t from-black/70 to-transparent pt-6">
          <LiveChat comments={feed.comments} hearts={feed.hearts} />
          <div className="flex items-center justify-center gap-4 pb-4">
            <RoundButton
              label={snapshot.muted ? t("Unmute") : t("Mute")}
              pressed={snapshot.muted}
              onClick={() => controller()?.setMuted(!snapshot.muted)}
            >
              {snapshot.muted ? <MicOff aria-hidden="true" size={24} /> : <Mic aria-hidden="true" size={24} />}
            </RoundButton>
            <RoundButton
              label={snapshot.cameraOff ? t("Turn camera on") : t("Turn camera off")}
              pressed={snapshot.cameraOff}
              onClick={() => controller()?.setCameraOff(!snapshot.cameraOff)}
            >
              {snapshot.cameraOff ? <VideoOff aria-hidden="true" size={24} /> : <Video aria-hidden="true" size={24} />}
            </RoundButton>
            <RoundButton label={t("Switch camera")} onClick={() => void controller()?.switchCamera()}>
              <SwitchCamera aria-hidden="true" size={24} />
            </RoundButton>
            <RoundButton label={t("End")} color="red" onClick={() => setConfirmingEnd(true)}>
              <PhoneOff aria-hidden="true" size={24} />
            </RoundButton>
          </div>
        </div>
      )}

      {onAir && confirmingEnd && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={endTitleId}
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-6"
        >
          <div className="w-full max-w-xs rounded-2xl bg-neutral-900 p-5 text-center shadow-xl">
            <h2 id={endTitleId} className="text-lg font-semibold">
              {t("End your live?")}
            </h2>
            <p className="mt-1 text-sm text-white/70">{t("Your friends won't be able to watch anymore.")}</p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmingEnd(false)}
                className="flex-1 rounded-full bg-white/15 py-2 font-semibold hover:bg-white/25"
              >
                {t("Keep going")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmingEnd(false);
                  void controller()?.end();
                }}
                className="flex-1 rounded-full bg-red-600 py-2 font-semibold hover:bg-red-700"
              >
                {t("End live")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
