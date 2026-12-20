/* ============================================================
 * MEDIA HELPERS shared by 1:1 and group calls
 *
 * Screen sharing swaps the outgoing video track with
 * RTCRtpSender.replaceTrack, which needs no renegotiation. So
 * every connection gets a video slot from the start, even in a
 * voice call (an empty "sendrecv" video transceiver).
 * ============================================================ */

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
