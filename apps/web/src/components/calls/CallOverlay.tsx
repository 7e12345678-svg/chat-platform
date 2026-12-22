"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, MonitorOff, MonitorUp, Phone, PhoneOff, Video, VideoOff, Volume2 } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import type { CallSnapshot } from "@/lib/calls/call-controller";
import { isScreenShareSupported } from "@/lib/calls/media";
import { playNotificationSound } from "@/lib/chat/notifications";
import { getInitial } from "@/lib/profiles/profile";
import { t } from "@/lib/i18n";

export interface CallOverlayProps {
  call: CallSnapshot;
  peerName: string;
  peerAvatarUrl?: string | null;
  onAccept: () => void;
  onDecline: () => void;
  onHangUp: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  /** Without it (or without browser support), no share button. */
  onToggleScreenShare?: () => void;
}

const RING_INTERVAL_MS = 2000;

/** "1:05", "12:30", "1:02:03" */
export function formatCallDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");

  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

/**
 * Plays a MediaStream in a <video> or <audio> element.
 * onBlocked runs when the browser refuses to autoplay sound
 * (NotAllowedError); playing again from a tap then works.
 */
export function useStreamRef<T extends HTMLMediaElement>(
  stream: MediaStream | null,
  onBlocked?: () => void,
) {
  const ref = useRef<T | null>(null);
  const onBlockedRef = useRef(onBlocked);

  useEffect(() => {
    onBlockedRef.current = onBlocked;
  });

  // After every render: the element can appear later than the
  // stream (the other person starts sharing their screen).
  useEffect(() => {
    const element = ref.current;

    if (!element || element.srcObject === stream) {
      return;
    }

    element.srcObject = stream;

    if (stream) {
      Promise.resolve(element.play()).catch((error: unknown) => {
        const name = (error as { name?: unknown } | null)?.name;

        // AbortError: a newer stream replaced this one.
        if (name === "NotAllowedError") {
          console.warn("[call] the browser blocked autoplay of the call's sound");
          onBlockedRef.current?.();
        }
      });
    }
  });

  return ref;
}

/**
 * Full-screen call UI: incoming (accept / decline), outgoing
 * (ringing), connecting / active (video or voice) and a short
 * "ended" screen. Renders nothing while idle.
 */
export function CallOverlay(props: CallOverlayProps) {
  if (props.call.phase === "idle") {
    return null;
  }

  return <CallOverlayContent {...props} />;
}

function CallOverlayContent({
  call,
  peerName,
  peerAvatarUrl,
  onAccept,
  onDecline,
  onHangUp,
  onToggleMute,
  onToggleCamera,
  onToggleScreenShare,
}: CallOverlayProps) {
  const [now, setNow] = useState(() => Date.now());
  const [soundBlocked, setSoundBlocked] = useState(false);
  const blockSound = () => setSoundBlocked(true);

  const remoteVideoRef = useStreamRef<HTMLVideoElement>(call.remoteStream, blockSound);
  const remoteAudioRef = useStreamRef<HTMLAudioElement>(call.remoteStream, blockSound);

  // A tap is a user gesture: the browser lets the sound play now.
  const turnOnSound = () => {
    const players = [remoteAudioRef.current, call.video ? remoteVideoRef.current : null];

    void Promise.all(
      players.map((player) => (player && player.srcObject ? player.play() : undefined)),
    )
      .then(() => setSoundBlocked(false))
      .catch(() => setSoundBlocked(true));
  };
  const localVideoRef = useStreamRef<HTMLVideoElement>(
    call.screenSharing ? call.screenStream : call.localStream,
  );
  const [canShare] = useState(() => isScreenShareSupported());

  // Call timer.
  useEffect(() => {
    if (!call.connectedAt) {
      return;
    }

    const intervalId = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(intervalId);
  }, [call.connectedAt]);

  // Ring while a call is coming in.
  useEffect(() => {
    if (call.phase !== "incoming") {
      return;
    }

    playNotificationSound();
    const intervalId = setInterval(playNotificationSound, RING_INTERVAL_MS);

    return () => clearInterval(intervalId);
  }, [call.phase]);

  const inCall = call.phase === "connecting" || call.phase === "active";
  const showVideo = inCall && (call.video || call.remoteScreenSharing || call.screenSharing);
  const hasRemoteVideo =
    Boolean(call.remoteStream?.getVideoTracks().length) &&
    (call.remoteScreenSharing || (call.video && !call.remoteCameraOff));

  const kindLabel = call.video ? "video call" : "voice call";

  const statusText =
    call.phase === "incoming"
      ? `Incoming ${kindLabel}…`
      : call.phase === "outgoing"
        ? t("Calling…")
        : call.phase === "connecting"
          ? t("Connecting…")
          : call.phase === "active" && call.reconnecting
            ? t("Reconnecting…")
            : call.phase === "active" && call.connectedAt
              ? formatCallDuration((now - call.connectedAt) / 1000)
              : call.endReason
                ? t(call.endReason)
                : t("Call ended");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${call.video ? t("Video") : t("Voice")} call with ${peerName}`}
      className="fixed inset-0 z-120 flex flex-col bg-black/90 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-white backdrop-blur"
    >
      {/* Remote audio (voice calls; video calls play through <video>). */}
      {!call.video && <audio ref={remoteAudioRef} autoPlay />}

      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {showVideo && (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            // Voice calls play sound through <audio>.
            muted={!call.video}
            aria-label={call.remoteScreenSharing ? `${peerName}'s screen` : undefined}
            className={`absolute inset-0 h-full w-full object-contain ${
              hasRemoteVideo ? "" : "invisible"
            }`}
          />
        )}

        {(!showVideo || !hasRemoteVideo) && (
          <div className="relative flex flex-col items-center gap-4 px-6 text-center">
            <div className={call.phase === "incoming" || call.phase === "outgoing" ? "animate-pulse" : ""}>
              <Avatar
                src={peerAvatarUrl ?? undefined}
                alt={peerName}
                fallback={getInitial(peerName)}
                size="xl"
              />
            </div>
            <h2 className="text-xl font-semibold">{peerName}</h2>
          </div>
        )}

        <p
          role="status"
          className={`absolute left-1/2 -translate-x-1/2 rounded-full bg-black/50 px-3 py-1 text-sm ${
            showVideo && hasRemoteVideo ? "top-4" : "top-[62%]"
          }`}
        >
          {statusText}
        </p>

        {showVideo && (call.screenSharing || (call.video && call.localStream)) && (
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            aria-label={call.screenSharing ? t("Your screen") : t("Your camera")}
            className={`absolute bottom-4 right-4 h-36 w-24 rounded-xl border border-white/20 bg-black object-cover shadow-xl sm:h-40 sm:w-56 ${
              call.cameraOff && !call.screenSharing ? "opacity-30" : ""
            } ${call.screenSharing ? "object-contain" : "-scale-x-100"}`}
          />
        )}

        {inCall && soundBlocked && call.remoteStream && (
          <button
            type="button"
            onClick={turnOnSound}
            className="absolute left-1/2 top-[72%] flex -translate-x-1/2 items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black shadow-lg"
          >
            <Volume2 aria-hidden="true" size={16} /> {t("Tap to turn on sound")}
          </button>
        )}

        {inCall && call.remoteMuted && (
          <p className="absolute left-4 top-4 flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 text-xs">
            <MicOff aria-hidden="true" size={14} /> {peerName} is muted
          </p>
        )}
      </div>

      {/* Controls */}
      <div className="flex shrink-0 items-center justify-center gap-4 pb-10 pt-6">
        {call.phase === "incoming" && (
          <>
            <RoundButton label={t("Decline")} color="red" onClick={onDecline}>
              <PhoneOff aria-hidden="true" size={24} />
            </RoundButton>
            <RoundButton label={t("Accept")} color="green" onClick={onAccept}>
              {call.video ? <Video aria-hidden="true" size={24} /> : <Phone aria-hidden="true" size={24} />}
            </RoundButton>
          </>
        )}

        {(call.phase === "outgoing" ||
          call.phase === "connecting" ||
          call.phase === "active") && (
          <>
            <RoundButton
              label={call.muted ? t("Unmute") : t("Mute")}
              pressed={call.muted}
              onClick={onToggleMute}
            >
              {call.muted ? <MicOff aria-hidden="true" size={24} /> : <Mic aria-hidden="true" size={24} />}
            </RoundButton>

            {call.video && (
              <RoundButton
                label={call.cameraOff ? t("Turn camera on") : t("Turn camera off")}
                pressed={call.cameraOff}
                onClick={onToggleCamera}
              >
                {call.cameraOff ? <VideoOff aria-hidden="true" size={24} /> : <Video aria-hidden="true" size={24} />}
              </RoundButton>
            )}

            {onToggleScreenShare && canShare && inCall && (
              <RoundButton
                label={call.screenSharing ? t("Stop sharing") : t("Share screen")}
                pressed={call.screenSharing}
                onClick={onToggleScreenShare}
              >
                {call.screenSharing ? <MonitorOff aria-hidden="true" size={24} /> : <MonitorUp aria-hidden="true" size={24} />}
              </RoundButton>
            )}

            <RoundButton label={t("Hang up")} color="red" onClick={onHangUp}>
              <PhoneOff aria-hidden="true" size={24} />
            </RoundButton>
          </>
        )}
      </div>
    </div>
  );
}

export function RoundButton({
  label,
  color,
  pressed,
  onClick,
  children,
}: {
  label: string;
  color?: "red" | "green";
  pressed?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const style =
    color === "red"
      ? "bg-red-500 hover:bg-red-600"
      : color === "green"
        ? "bg-green-500 hover:bg-green-600"
        : pressed
          ? "bg-white text-black hover:bg-white/90"
          : "bg-white/15 hover:bg-white/25";

  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      className={`flex h-14 w-14 items-center justify-center rounded-full text-xl transition ${style}`}
    >
      {children}
    </button>
  );
}
