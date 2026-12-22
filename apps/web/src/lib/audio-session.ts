/* ============================================================
 * AUDIO SESSION (Safari 16.4+ / iOS 17+: navigator.audioSession)
 *
 * After the microphone was used (a voice message, a call), iOS
 * can keep the page in "play and record" mode: sound then
 * comes out of the earpiece, very quietly, or obeys the
 * silent switch, so voice messages seem to have no sound.
 *
 * - "playback" while a voice message / audio file plays: the
 *   loudspeaker (or headphones), even with the switch on silent
 * - "play-and-record" while recording or in a call
 * - "auto" afterwards: the browser decides again
 *
 * Other browsers don't have the API: every call does nothing.
 * ============================================================ */

export type AudioSessionType =
  | "auto"
  | "playback"
  | "transient"
  | "transient-solo"
  | "ambient"
  | "play-and-record";

interface AudioSessionLike {
  type: AudioSessionType;
}

function getAudioSession(): AudioSessionLike | null {
  if (typeof navigator === "undefined") {
    return null;
  }

  const session = (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession;

  return session && typeof session === "object" && "type" in session ? session : null;
}

/** Switch the page's audio mode where the browser supports it. */
export function setAudioSessionType(type: AudioSessionType): void {
  const session = getAudioSession();

  if (!session || session.type === type) {
    return;
  }

  try {
    session.type = type;
  } catch {
    // Refused (e.g. while a call holds the microphone): keep the current mode.
  }
}

/** Back to "auto", unless something else changed the mode meanwhile. */
export function releaseAudioSessionType(type: AudioSessionType): void {
  const session = getAudioSession();

  if (session?.type === type) {
    setAudioSessionType("auto");
  }
}
