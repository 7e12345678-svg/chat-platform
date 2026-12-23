"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { releaseAudioSessionType, setAudioSessionType } from "@/lib/audio-session";
import { cycleVoiceSpeed, useVoiceSpeed } from "@/lib/chat/voice-speed";
import { t } from "@/lib/i18n";

/** "0:07", "2:15" */
export function formatAudioTime(totalSeconds: number): string {
  const seconds = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export interface AudioPlayerProps {
  url: string | null;
  /** Known length (voice messages). Recorded WebM files often report Infinity. */
  durationMs?: number | null;
  /** Style for the sender's own (coloured) bubble. */
  onPrimary?: boolean;
  /** Voice message (🎤) or an audio file (shows its name). */
  voice?: boolean;
  name?: string;
}

/** Only one clip plays at a time across the page. */
let currentlyPlaying: HTMLAudioElement | null = null;

/** This clip plays now: any other one stops. */
function claimPlayback(audio: HTMLAudioElement) {
  if (currentlyPlaying && currentlyPlaying !== audio) {
    currentlyPlaying.pause();
  }

  currentlyPlaying = audio;
}

/**
 * Compact player for voice messages and audio files:
 * play/pause, a seek bar, the time and (voice) the speed.
 */
export function AudioPlayer({
  url,
  durationMs,
  onPrimary = false,
  voice = false,
  name,
}: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  /** The clip downloaded whole, when streaming it failed. */
  const [copyUrl, setCopyUrl] = useState<string | null>(null);
  const [playRequested, setPlayRequested] = useState(false);
  /** The link a whole copy was already tried for. */
  const copiedForRef = useRef<string | null>(null);

  // A new link (messages are refreshed): a fresh start.
  const [shownUrl, setShownUrl] = useState(url);

  if (url !== shownUrl) {
    setShownUrl(url);
    setFailed(false);
    setCopyUrl(null);
    setPlayRequested(false);
  }

  useEffect(() => {
    return () => {
      if (copyUrl) URL.revokeObjectURL(copyUrl);
    };
  }, [copyUrl]);

  // The whole copy is ready: play it if that was asked for.
  useEffect(() => {
    if (copyUrl && playRequested) {
      audioRef.current?.play().catch(() => undefined);
    }
  }, [copyUrl, playRequested]);

  const knownDuration = durationMs ? durationMs / 1000 : null;
  const duration =
    knownDuration ??
    (mediaDuration !== null && Number.isFinite(mediaDuration) ? mediaDuration : 0);

  const voiceSpeed = useVoiceSpeed();
  const speed = voice ? voiceSpeed : 1;

  // Loading a clip puts playbackRate back to defaultPlaybackRate.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    audio.defaultPlaybackRate = speed;
    audio.playbackRate = speed;
  }, [speed]);

  // Stop when the bubble goes away (conversation switch, delete).
  useEffect(() => {
    const audio = audioRef.current;

    return () => {
      audio?.pause();

      if (currentlyPlaying === audio) {
        currentlyPlaying = null;
        releaseAudioSessionType("playback");
      }
    };
  }, []);

  const togglePlay = async () => {
    const audio = audioRef.current;

    if (!audio || !url) {
      return;
    }

    if (!audio.paused) {
      audio.pause();
      return;
    }

    claimPlayback(audio);
    setPlayRequested(true);
    // iPhone: the loudspeaker, not the earpiece (after the mic was used).
    setAudioSessionType("playback");

    try {
      await audio.play();
    } catch (error) {
      // AbortError: paused or replaced while starting; NotAllowedError:
      // the browser wants another tap. Only a format it can't decode
      // makes the clip unplayable.
      if ((error as { name?: unknown } | null)?.name === "NotSupportedError") {
        void handleError();
      }
    }
  };

  /**
   * Streaming failed. Chrome (Android, computers) can't seek inside
   * the WebM files newer iPhones record (no length, no index), so
   * once, the clip is downloaded whole and played from memory.
   * Only when that fails too is it unplayable.
   */
  const handleError = async () => {
    if (!url || copiedForRef.current === url) {
      setFailed(true);
      return;
    }

    copiedForRef.current = url;

    try {
      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(`Audio download failed: ${response.status}`);
      }

      const blob = await response.blob();

      if (copiedForRef.current === url) {
        setCopyUrl(URL.createObjectURL(blob));
      }
    } catch (error) {
      console.warn("[audio] could not download the clip:", error);
      setFailed(true);
    }
  };

  /** Paused or finished: the page's normal audio mode again. */
  const handleStopped = () => {
    setIsPlaying(false);

    if (currentlyPlaying === audioRef.current) {
      releaseAudioSessionType("playback");
    }
  };

  const handleSeek = (value: number) => {
    const audio = audioRef.current;

    if (!audio || !duration) {
      return;
    }

    audio.currentTime = value;
    setCurrentTime(value);
  };

  const progress = duration ? Math.min(currentTime / duration, 1) : 0;
  const label = voice ? "voice message" : (name ?? "audio");

  return (
    <div
      className={[
        "mb-1.5 flex min-w-[220px] max-w-full items-center gap-2.5 rounded-xl px-2.5 py-2",
        onPrimary ? "bg-white/15" : "bg-(--surface-hover)",
      ].join(" ")}
    >
      <audio
        ref={audioRef}
        src={copyUrl ?? url ?? undefined}
        // A voice message's length is known: nothing is downloaded
        // until it is played. ("metadata" also breaks iPhone WebM
        // clips in Chrome: it can't seek back to their start.)
        preload={knownDuration ? "none" : "metadata"}
        onPlay={() => setIsPlaying(true)}
        onPause={handleStopped}
        onEnded={() => {
          handleStopped();
          setCurrentTime(0);
        }}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setMediaDuration(event.currentTarget.duration)}
        onError={() => void handleError()}
      />

      <button
        type="button"
        onClick={() => void togglePlay()}
        disabled={!url || failed}
        aria-label={`${isPlaying ? t("Pause") : t("Play")} ${label}`}
        className={[
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm transition disabled:opacity-40",
          onPrimary
            ? "bg-white text-(--primary) hover:bg-white/90"
            : "bg-(--primary) text-white hover:brightness-110",
        ].join(" ")}
      >
        {isPlaying ? <Pause aria-hidden="true" size={16} fill="currentColor" /> : <Play aria-hidden="true" size={16} className="ml-0.5" fill="currentColor" />}
      </button>

      <div className="min-w-0 flex-1">
        {!voice && name && (
          <p className="mb-0.5 truncate text-xs font-medium">{name}</p>
        )}

        <input
          type="range"
          min={0}
          max={duration || 1}
          step={0.1}
          value={Math.min(currentTime, duration || 1)}
          onChange={(event) => handleSeek(Number(event.target.value))}
          disabled={!duration}
          aria-label={`Seek ${label}`}
          className={[
            "h-1.5 w-full cursor-pointer appearance-none rounded-full",
            onPrimary ? "accent-white" : "accent-(--primary)",
          ].join(" ")}
          style={{
            background: `linear-gradient(to right, ${
              onPrimary ? "rgba(255,255,255,0.9)" : "var(--primary)"
            } ${progress * 100}%, ${
              onPrimary ? "rgba(255,255,255,0.3)" : "var(--border)"
            } ${progress * 100}%)`,
          }}
        />

        <p
          className={[
            "mt-0.5 text-[10px] tabular-nums",
            onPrimary ? "text-white/75" : "text-(--text-muted)",
          ].join(" ")}
        >
          {failed
            ? t("Can't play this audio")
            : isPlaying || currentTime > 0
              ? `${formatAudioTime(currentTime)} / ${formatAudioTime(duration)}`
              : `${voice ? "🎤 " : ""}${formatAudioTime(duration)}`}
        </p>
      </div>

      {voice && (
        <button
          type="button"
          onClick={cycleVoiceSpeed}
          aria-label={`${t("Playback speed")}: ${speed}×`}
          title={t("Playback speed")}
          className={[
            "h-8 w-10 shrink-0 rounded-full text-xs font-semibold tabular-nums transition",
            onPrimary
              ? "bg-white/20 text-white hover:bg-white/30"
              : "bg-(--background) text-(--text-secondary) hover:text-(--text-primary)",
          ].join(" ")}
        >
          {speed}×
        </button>
      )}
    </div>
  );
}
