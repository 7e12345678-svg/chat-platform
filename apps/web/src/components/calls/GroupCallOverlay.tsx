"use client";

import { useEffect, useState } from "react";
import { Mic, MicOff, MonitorOff, MonitorUp, PhoneOff, Video, VideoOff } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import type { GroupCallSnapshot, GroupPeer } from "@/lib/calls/group-call-controller";
import { isScreenShareSupported } from "@/lib/calls/media";
import { getInitial } from "@/lib/profiles/profile";

import { formatCallDuration, RoundButton, useStreamRef } from "./CallOverlay";
import { t } from "@/lib/i18n";

export interface GroupCallOverlayProps {
  call: GroupCallSnapshot;
  groupName: string;
  /** Name + photo of a participant. */
  personFor: (userId: string) => { name: string; avatarUrl: string | null };
  onLeave: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
}

function Tile({
  name,
  avatarUrl,
  stream,
  showVideo,
  muted,
  mirrored,
  isSelf,
  label,
  connecting,
}: {
  name: string;
  avatarUrl: string | null;
  stream: MediaStream | null;
  showVideo: boolean;
  muted: boolean;
  mirrored?: boolean;
  isSelf?: boolean;
  label?: string;
  connecting?: boolean;
}) {
  const videoRef = useStreamRef<HTMLVideoElement>(stream);
  const audioRef = useStreamRef<HTMLAudioElement>(isSelf ? null : stream);

  return (
    <div className="relative flex aspect-video min-h-0 items-center justify-center overflow-hidden rounded-2xl bg-white/5">
      {/* Others' sound always plays through <audio>. */}
      {!isSelf && <audio ref={audioRef} autoPlay />}

      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        aria-label={label}
        className={`absolute inset-0 h-full w-full ${label?.includes("screen") ? "object-contain" : "object-cover"} ${
          mirrored ? "-scale-x-100" : ""
        } ${showVideo ? "" : "invisible"}`}
      />

      {!showVideo && (
        <div className="flex flex-col items-center gap-2">
          <Avatar src={avatarUrl ?? undefined} alt={name} fallback={getInitial(name)} size="lg" />
        </div>
      )}

      <span className="absolute bottom-2 left-2 flex max-w-[80%] items-center gap-1 truncate rounded-full bg-black/60 px-2 py-0.5 text-xs">
        {muted && <MicOff aria-hidden="true" size={12} className="shrink-0" />}
        {name}
        {connecting ? " · connecting…" : ""}
      </span>
    </div>
  );
}

/** Full-screen group call: a grid of people + controls. */
export function GroupCallOverlay(props: GroupCallOverlayProps) {
  if (props.call.phase === "idle") {
    return null;
  }

  return <GroupCallContent {...props} />;
}

function GroupCallContent({
  call,
  groupName,
  personFor,
  onLeave,
  onToggleMute,
  onToggleCamera,
  onToggleScreenShare,
}: GroupCallOverlayProps) {
  const [now, setNow] = useState(() => Date.now());
  const [canShare] = useState(() => isScreenShareSupported());

  useEffect(() => {
    if (!call.joinedAt) return;

    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [call.joinedAt]);

  const status =
    call.phase === "joining"
      ? t("Joining…")
      : call.phase === "ended"
        ? (call.endReason ?? t("Call ended"))
        : call.joinedAt
          ? `${formatCallDuration((now - call.joinedAt) / 1000)} · ${call.peers.length + 1} in call`
          : "";

  const count = call.peers.length + 1;
  const columns = count <= 1 ? "grid-cols-1" : count <= 4 ? "grid-cols-2" : "grid-cols-2 md:grid-cols-3";

  const peerHasVideo = (peer: GroupPeer) =>
    Boolean(peer.stream?.getVideoTracks().length) && (peer.screen || (call.video && !peer.cameraOff));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Group call in {name}", { name: groupName })}
      className="fixed inset-0 z-120 flex flex-col bg-black/95 text-white"
    >
      <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold">{groupName}</h2>
          <p role="status" className="text-xs text-white/70">
            {status}
          </p>
        </div>
      </div>

      <div className={`grid min-h-0 flex-1 content-center gap-2 overflow-y-auto p-3 ${columns}`}>
        <Tile
          name="You"
          avatarUrl={personFor("me").avatarUrl}
          stream={call.screenSharing ? call.screenStream : call.localStream}
          showVideo={call.screenSharing || (call.video && !call.cameraOff)}
          muted={call.muted}
          mirrored={!call.screenSharing}
          isSelf
          label={call.screenSharing ? t("Your screen") : t("Your camera")}
        />

        {call.peers.map((peer) => {
          const person = personFor(peer.userId);

          return (
            <Tile
              key={peer.userId}
              name={person.name}
              avatarUrl={person.avatarUrl}
              stream={peer.stream}
              showVideo={peerHasVideo(peer)}
              muted={peer.muted}
              label={peer.screen ? `${person.name}'s screen` : `${person.name}'s camera`}
              connecting={!peer.connected}
            />
          );
        })}

        {call.phase === "active" && call.peers.length === 0 && (
          <p className="col-span-full text-center text-sm text-white/60">{t("Waiting for others to join…")}</p>
        )}
      </div>

      {call.phase !== "ended" && (
        <div className="flex shrink-0 items-center justify-center gap-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-4">
          <RoundButton label={call.muted ? t("Unmute") : t("Mute")} pressed={call.muted} onClick={onToggleMute}>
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

          {canShare && call.phase === "active" && (
            <RoundButton
              label={call.screenSharing ? t("Stop sharing") : t("Share screen")}
              pressed={call.screenSharing}
              onClick={onToggleScreenShare}
            >
              {call.screenSharing ? <MonitorOff aria-hidden="true" size={24} /> : <MonitorUp aria-hidden="true" size={24} />}
            </RoundButton>
          )}

          <RoundButton label={t("Leave call")} color="red" onClick={onLeave}>
            <PhoneOff aria-hidden="true" size={24} />
          </RoundButton>
        </div>
      )}
    </div>
  );
}
