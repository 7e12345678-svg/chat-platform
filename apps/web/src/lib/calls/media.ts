/* ============================================================
 * MEDIA HELPERS shared by 1:1 and group calls
 *
 * Screen sharing swaps the outgoing video track with
 * RTCRtpSender.replaceTrack, which needs no renegotiation. So
 * every connection gets a video slot from the start, even in a
 * voice call (an empty "sendrecv" video transceiver).
 * ============================================================ */

export type GetUserMedia = (constraints: MediaStreamConstraints) => Promise<MediaStream>;

function namedError(name: string, message: string): Error {
  return Object.assign(new Error(message), { name });
}

/**
 * Microphone (and the front camera for video) for a call.
 * Without getUserMedia (tests inject one), the browser's,
 * with a named error where it can't work: http:// pages
 * (InsecureContextError) or no API at all (NotSupportedError).
 */
export function openCallMedia(
  video: boolean,
  size: { width: number; height: number },
  getUserMedia?: GetUserMedia,
): Promise<MediaStream> {
  let open = getUserMedia;

  if (!open) {
    // Browsers hide navigator.mediaDevices on http:// pages.
    if (typeof window !== "undefined" && window.isSecureContext === false) {
      return Promise.reject(namedError("InsecureContextError", "Not a secure context"));
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return Promise.reject(namedError("NotSupportedError", "getUserMedia is not available"));
    }

    open = (constraints) => navigator.mediaDevices.getUserMedia(constraints);
  }

  return open({
    audio: { echoCancellation: true, noiseSuppression: true },
    video: video
      ? { width: { ideal: size.width }, height: { ideal: size.height }, facingMode: { ideal: "user" } }
      : false,
  });
}

/** What went wrong opening the camera / microphone, for people. */
export function describeMediaError(error: unknown, video: boolean): string {
  const name = (error as { name?: unknown } | null)?.name;

  if (name === "InsecureContextError") {
    return "Calls need a secure connection. Open the app with https:// (or on localhost) to use the microphone.";
  }

  if (name === "NotSupportedError") {
    return "This browser can't make calls. Try the latest Chrome, Safari or Firefox.";
  }

  if (name === "NotAllowedError" || name === "SecurityError") {
    return video
      ? "Camera or microphone access is blocked. Allow it for this site in your browser settings, then try again."
      : "Microphone access is blocked. Allow it for this site in your browser settings, then try again.";
  }

  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return video ? "No camera or microphone found." : "No microphone found.";
  }

  if (name === "NotReadableError") {
    return "Your camera or microphone is being used by another app.";
  }

  return "Could not access your camera or microphone.";
}

/** Media state each side tells the other ("state" signal). */
export interface MediaState {
  muted: boolean;
  cameraOff: boolean;
  screen: boolean;
}

export function readMediaState(payload: unknown): MediaState | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const value = payload as Record<string, unknown>;

  return {
    muted: Boolean(value.muted),
    cameraOff: Boolean(value.cameraOff),
    screen: Boolean(value.screen),
  };
}

/** Caller side: add an empty video slot when there's no camera. */
export function addVideoSlot(peer: RTCPeerConnection, stream: MediaStream) {
  if (stream.getVideoTracks().length === 0 && typeof peer.addTransceiver === "function") {
    peer.addTransceiver("video", { direction: "sendrecv" });
  }
}

/** Callee side (after the offer): let us send on the video slot. */
export function openVideoSlot(peer: RTCPeerConnection) {
  if (typeof peer.getTransceivers !== "function") {
    return;
  }

  for (const transceiver of peer.getTransceivers()) {
    if (transceiver.receiver?.track?.kind === "video" && !transceiver.sender.track) {
      transceiver.direction = "sendrecv";
    }
  }
}

/** The sender of our video (camera or empty slot), if any. */
export function getVideoSender(peer: RTCPeerConnection): RTCRtpSender | null {
  if (typeof peer.getTransceivers === "function") {
    const transceiver = peer
      .getTransceivers()
      .find(
        (item) =>
          item.sender.track?.kind === "video" ||
          (!item.sender.track && item.receiver?.track?.kind === "video"),
      );

    if (transceiver) {
      return transceiver.sender;
    }
  }

  if (typeof peer.getSenders === "function") {
    return peer.getSenders().find((sender) => sender.track?.kind === "video") ?? null;
  }

  return null;
}

export function isScreenShareSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getDisplayMedia === "function"
  );
}

export async function openScreen(): Promise<MediaStream> {
  return navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 15, max: 30 } },
    audio: false,
  });
}

export function describeScreenError(error: unknown): string | null {
  const name = error instanceof Error ? error.name : "";

  // The user closed the picker: not an error.
  if (name === "NotAllowedError" || name === "AbortError") {
    return null;
  }

  return "Could not share your screen.";
}
