"use client";

import { useEffect, useRef, useState } from "react";

/* ============================================================
 * VOICE MESSAGE RECORDING (MediaRecorder)
 *
 * Chrome/Edge record WebM/Opus, Safari MP4/AAC, Firefox
 * Ogg/Opus. The file type sent to the server is the base type
 * without codecs (e.g. "audio/webm").
 * ============================================================ */

export const MAX_VOICE_DURATION_MS = 5 * 60 * 1000;

/** Shorter taps are treated as accidental. */
export const MIN_VOICE_DURATION_MS = 500;

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
];

export function pickRecordingMimeType(
  isTypeSupported: (type: string) => boolean,
): string | undefined {
  return MIME_CANDIDATES.find((type) => {
    try {
      return isTypeSupported(type);
    } catch {
      return false;
    }
  });
}

/** "audio/webm;codecs=opus" → "audio/webm" */
export function baseMimeType(type: string): string {
  return type.split(";")[0].trim().toLowerCase();
}

export function voiceFileName(type: string): string {
  const base = baseMimeType(type);

  if (base === "audio/mp4") {
    return "voice-message.m4a";
  }

  if (base === "audio/ogg") {
    return "voice-message.ogg";
  }

  return "voice-message.webm";
}

export interface RecordedVoice {
  file: File;
  durationMs: number;
}

function describeMicError(error: unknown): string {
  const name = error instanceof Error ? error.name : "";

  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Allow microphone access to record a voice message.";
  }

  if (name === "NotFoundError") {
    return "No microphone found.";
  }

  return "Could not start recording.";
}

/**
 * start() asks for the microphone and records; stop() resolves
 * with the recorded file (null if too short); cancel() throws
 * the recording away.
 */
export function useVoiceRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const cleanup = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    setIsRecording(false);
    setElapsedMs(0);
  };

  /** Resolves with an error message, or null once recording. */
  const start = async (): Promise<string | null> => {
    if (recorderRef.current) {
      return null;
    }

    if (
      typeof window === "undefined" ||
      typeof MediaRecorder === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      return "Voice messages are not supported in this browser.";
    }

    let stream: MediaStream;

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (error) {
      return describeMicError(error);
    }

    const mimeType = pickRecordingMimeType((type) => MediaRecorder.isTypeSupported(type));

    let recorder: MediaRecorder;

    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      return "Could not start recording.";
    }

    streamRef.current = stream;
    recorderRef.current = recorder;
    chunksRef.current = [];

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.start(250);
    startedAtRef.current = Date.now();
    setIsRecording(true);
    setElapsedMs(0);

    timerRef.current = setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, 200);

    return null;
  };

  const stop = (): Promise<RecordedVoice | null> => {
    const recorder = recorderRef.current;

    if (!recorder) {
      return Promise.resolve(null);
    }

    const durationMs = Math.min(Date.now() - startedAtRef.current, MAX_VOICE_DURATION_MS);

    return new Promise((resolve) => {
      recorder.onstop = () => {
        const type = baseMimeType(recorder.mimeType || chunksRef.current[0]?.type || "audio/webm");
        const blob = new Blob(chunksRef.current, { type });

        cleanup();

        if (durationMs < MIN_VOICE_DURATION_MS || blob.size === 0) {
          resolve(null);
          return;
        }

        resolve({
          file: new File([blob], voiceFileName(type), { type }),
          durationMs,
        });
      };

      recorder.stop();
    });
  };

  const cancel = () => {
    const recorder = recorderRef.current;

    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.stop();
    }

    cleanup();
  };

  // Leaving the conversation stops the microphone.
  useEffect(() => {
    return () => {
      const recorder = recorderRef.current;

      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        recorder.stop();
      }

      streamRef.current?.getTracks().forEach((track) => track.stop());

      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    };
  }, []);

  return { isRecording, elapsedMs, start, stop, cancel };
}
