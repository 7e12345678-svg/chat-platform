import {
  addVideoSlot,
  describeScreenError,
  getVideoSender,
  openScreen,
  openVideoSlot,
  readMediaState,
} from "./media";

/* ============================================================
 * 1:1 VOICE / VIDEO CALLS (WebRTC)
 * ============================================================
 *
 * Signalling goes through POST /api/calls/signal and arrives
 * via Realtime (call_signals). Media flows peer to peer.
 *
 *   caller                         callee
 *   ──────                         ──────
 *   start()  ── offer ──────────▶  "incoming"
 *            ◀───────── answer ──  accept()
 *            ◀──── ice ────▶       (both ways, any time)
 *   hangUp() ── end ────────────▶  (or decline / busy)
 *
 * ICE candidates can arrive before the offer/answer they
 * belong to, so they are buffered per call id.
 * ============================================================ */

export type CallSignalKind =
  | "offer"
  | "answer"
  | "ice"
  | "end"
  | "decline"
  | "busy"
  | "state"
  | "leave";


export interface IncomingSignal {
  call_id: string;
  conversation_id: string;
  from_user_id: string;
  kind: CallSignalKind;
  payload: unknown;
}

export interface OutgoingSignal {
  conversationId: string;
  callId: string;
  toUserId: string;
  kind: CallSignalKind;
  payload?: unknown;
}

export type CallPhase =
  | "idle"
  | "outgoing"
  | "incoming"
  | "connecting"
  | "active"
  | "ended";

export interface CallSnapshot {
  phase: CallPhase;
  callId: string | null;
  conversationId: string | null;
  peerId: string | null;
  video: boolean;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
  /** Date.now() when media started flowing. */
  connectedAt: number | null;
  /** Shown while phase is "ended". */
  endReason: string | null;
  /** I started this call. */
  outgoing: boolean;
  /** I'm sharing my screen (screenStream holds it). */
  screenSharing: boolean;
  screenStream: MediaStream | null;
  /** What the other person told us ("state" signals). */
  remoteMuted: boolean;
  remoteCameraOff: boolean;
  remoteScreenSharing: boolean;
}

/** Sent to onCallEnded once a call I was part of is over. */
export interface CallSummary {
  callId: string;
  conversationId: string;
  peerId: string;
  video: boolean;
  outgoing: boolean;
  /** Date.now() when media started, or null if never connected. */
  connectedAt: number | null;
  endedAt: number;
  reason: string | null;
}

export const IDLE_CALL: CallSnapshot = {
  phase: "idle",
  callId: null,
  conversationId: null,
  peerId: null,
  video: false,
  localStream: null,
  remoteStream: null,
  muted: false,
  cameraOff: false,
  connectedAt: null,
  endReason: null,
  outgoing: false,
  screenSharing: false,
  screenStream: null,
  remoteMuted: false,
  remoteCameraOff: false,
  remoteScreenSharing: false,
};

export interface CallControllerOptions {
  userId: string;
  /** Resolves with an error message, or null. */
  sendSignal: (signal: OutgoingSignal) => Promise<string | null>;
  onChange: (snapshot: CallSnapshot) => void;
  iceServers?: RTCIceServer[];
  /** Injected in tests. */
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
  /** How long to ring before giving up (ms). */
  ringTimeoutMs?: number;
  /** How long the "Call ended" screen stays (ms). */
  endedDisplayMs?: number;
  /** In another kind of call (group): reply "busy". */
  isBusyElsewhere?: () => boolean;
  /** A call that reached the other person is over (for history). */
  onCallEnded?: (summary: CallSummary) => void;
  /** Injected in tests. */
  getDisplayMedia?: () => Promise<MediaStream>;
}

const DEFAULT_RING_TIMEOUT_MS = 45_000;
const DEFAULT_ENDED_DISPLAY_MS = 2_500;
const MAX_BUFFERED_CANDIDATES = 100;

/** Public STUN only; add TURN for strict NATs (see getIceServers). */
export function getIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

  const turnUrl = process.env.NEXT_PUBLIC_TURN_URL;

  if (turnUrl) {
    servers.push({
      urls: turnUrl,
      username: process.env.NEXT_PUBLIC_TURN_USERNAME,
      credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL,
    });
  }

  return servers;
}

function describeMediaError(error: unknown, video: boolean): string {
  const name = error instanceof Error ? error.name : "";

  if (name === "NotAllowedError" || name === "SecurityError") {
    return video
      ? "Allow camera and microphone access to make a video call."
      : "Allow microphone access to make a call.";
  }

  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return video ? "No camera or microphone found." : "No microphone found.";
  }

  if (name === "NotReadableError") {
    return "Your camera or microphone is being used by another app.";
  }

  return "Could not access your camera or microphone.";
}

function readSdp(payload: unknown): string | null {
  const sdp = (payload as { sdp?: unknown } | null)?.sdp;
  return typeof sdp === "string" ? sdp : null;
}

export class CallController {
  private snapshot: CallSnapshot = IDLE_CALL;
  private peer: RTCPeerConnection | null = null;
  private incomingOfferSdp: string | null = null;
  /** Local ICE candidates waiting until our SDP is sent. */
  private localCandidates: RTCIceCandidateInit[] = [];
  private localSdpSent = false;
  /** Remote ICE candidates per call id, until we can use them. */
  private remoteCandidates = new Map<string, RTCIceCandidateInit[]>();
  private ringTimer: ReturnType<typeof setTimeout> | null = null;
  private endedTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /** The offer reached the server (the call "happened"). */
  private offerSent = false;

  constructor(private readonly options: CallControllerOptions) {}

  getSnapshot(): CallSnapshot {
    return this.snapshot;
  }

  private get busy(): boolean {
    return this.snapshot.phase !== "idle" && this.snapshot.phase !== "ended";
  }

  private update(patch: Partial<CallSnapshot>) {
    if (this.disposed) {
      return;
    }

    this.snapshot = { ...this.snapshot, ...patch };
    this.options.onChange(this.snapshot);
  }

  private send(kind: CallSignalKind, payload?: unknown, target?: {
    callId: string;
    conversationId: string;
    peerId: string;
  }) {
    const callId = target?.callId ?? this.snapshot.callId;
    const conversationId = target?.conversationId ?? this.snapshot.conversationId;
    const toUserId = target?.peerId ?? this.snapshot.peerId;

    if (!callId || !conversationId || !toUserId) {
      return Promise.resolve("No active call");
    }

    return this.options.sendSignal({
      conversationId,
      callId,
      toUserId,
      kind,
      payload,
    });
  }

  /* ----------------------------------------------------------
   * Media + peer connection
   * ---------------------------------------------------------- */

  private async openMedia(video: boolean): Promise<MediaStream> {
    const getUserMedia =
      this.options.getUserMedia ??
      ((constraints: MediaStreamConstraints) =>
        navigator.mediaDevices.getUserMedia(constraints));

    return getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: video ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
    });
  }

  private createPeer(stream: MediaStream): RTCPeerConnection {
    const config: RTCConfiguration = {
      iceServers: this.options.iceServers ?? getIceServers(),
    };

    const peer = this.options.createPeerConnection
      ? this.options.createPeerConnection(config)
      : new RTCPeerConnection(config);

    const callId = this.snapshot.callId;

    for (const track of stream.getTracks()) {
      peer.addTrack(track, stream);
    }

    // Room for screen sharing later (voice calls have no camera).
    if (this.snapshot.outgoing) {
      addVideoSlot(peer, stream);
    }

    peer.onicecandidate = (event) => {
      if (!event.candidate || this.snapshot.callId !== callId) {
        return;
      }

      const candidate = event.candidate.toJSON();

      if (this.localSdpSent) {
        void this.send("ice", { candidate });
      } else {
        this.localCandidates.push(candidate);
      }
    };

    peer.ontrack = (event) => {
      const remoteStream =
        event.streams[0] ??
        new MediaStream([
          ...(this.snapshot.remoteStream?.getTracks() ?? []),
          event.track,
        ]);

      this.update({ remoteStream });
    };

    peer.onconnectionstatechange = () => {
      if (this.peer !== peer) {
        return;
      }

      if (peer.connectionState === "connected" && !this.snapshot.connectedAt) {
        this.update({ phase: "active", connectedAt: Date.now() });
      }

      if (peer.connectionState === "failed") {
        this.finish("Connection failed", true);
      }
    };

    this.peer = peer;
    return peer;
  }

  private flushLocalCandidates() {
    this.localSdpSent = true;

    const pending = this.localCandidates;
    this.localCandidates = [];

    for (const candidate of pending) {
      void this.send("ice", { candidate });
    }
  }

  private async flushRemoteCandidates(callId: string) {
    const pending = this.remoteCandidates.get(callId) ?? [];
    this.remoteCandidates.delete(callId);

    for (const candidate of pending) {
      await this.addRemoteCandidate(candidate);
    }
  }

  private async addRemoteCandidate(candidate: RTCIceCandidateInit) {
    try {
      await this.peer?.addIceCandidate(candidate);
    } catch (error) {
      console.warn("Ignored a bad ICE candidate:", error);
    }
  }

  /* ----------------------------------------------------------
   * Actions (UI)
   * ---------------------------------------------------------- */

  /** Call the other person. Resolves with an error message, or null. */
  async start(
    conversationId: string,
    peerId: string,
    video: boolean,
  ): Promise<string | null> {
    if (this.busy || this.options.isBusyElsewhere?.()) {
      return "You are already in a call.";
    }

    this.reset();

    const callId = crypto.randomUUID();

    this.update({
      ...IDLE_CALL,
      phase: "outgoing",
      callId,
      conversationId,
      peerId,
      video,
      outgoing: true,
    });

    let stream: MediaStream;

    try {
      stream = await this.openMedia(video);
    } catch (error) {
      this.reset();
      this.update(IDLE_CALL);
      return describeMediaError(error, video);
    }

    // Cancelled while the permission prompt was open.
    if (this.snapshot.callId !== callId) {
      stream.getTracks().forEach((track) => track.stop());
      return null;
    }

    this.update({ localStream: stream });

    try {
      const peer = this.createPeer(stream);
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);

      const sendError = await this.send("offer", { sdp: offer.sdp, video });

      if (sendError) {
        this.finish(null, false);
        return sendError;
      }

      this.offerSent = true;

      if (this.snapshot.callId !== callId) {
        return null;
      }

      this.flushLocalCandidates();
    } catch (error) {
      console.error("Failed to start call:", error);
      this.finish(null, false);
      return "Could not start the call.";
    }

    this.ringTimer = setTimeout(() => {
      if (this.snapshot.callId === callId && this.snapshot.phase === "outgoing") {
        this.finish("No answer", true);
      }
    }, this.options.ringTimeoutMs ?? DEFAULT_RING_TIMEOUT_MS);

    return null;
  }

  /** Answer the ringing call. Resolves with an error message, or null. */
  async accept(): Promise<string | null> {
    const { phase, callId, video } = this.snapshot;
    const offerSdp = this.incomingOfferSdp;

    if (phase !== "incoming" || !callId || !offerSdp) {
      return null;
    }

    this.clearRingTimer();
    this.update({ phase: "connecting" });

    let stream: MediaStream;

    try {
      stream = await this.openMedia(video);
    } catch (error) {
      void this.send("decline");
      this.finish(null, false);
      return describeMediaError(error, video);
    }

    // The caller hung up while the permission prompt was open.
    if (this.snapshot.callId !== callId) {
      stream.getTracks().forEach((track) => track.stop());
      return null;
    }

    this.update({ localStream: stream });

    try {
      const peer = this.createPeer(stream);
      await peer.setRemoteDescription({ type: "offer", sdp: offerSdp });
      openVideoSlot(peer);
      await this.flushRemoteCandidates(callId);

      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);

      const sendError = await this.send("answer", { sdp: answer.sdp });

      if (sendError) {
        this.finish(null, false);
        return sendError;
      }

      this.flushLocalCandidates();
    } catch (error) {
      console.error("Failed to answer call:", error);
      this.finish("Call failed", true);
      return "Could not connect the call.";
    }

    return null;
  }

  decline() {
    if (this.snapshot.phase !== "incoming") {
      return;
    }

    void this.send("decline");
    this.finish(null, false);
  }

  /** Cancel an outgoing call or leave an active one. */
  hangUp() {
    if (!this.busy) {
      return;
    }

    if (this.snapshot.phase === "incoming") {
      this.decline();
      return;
    }

    this.finish("Call ended", true);
  }

  toggleMute() {
    const muted = !this.snapshot.muted;

    this.snapshot.localStream?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });

    this.update({ muted });
    this.sendState();
  }

  toggleCamera() {
    const cameraOff = !this.snapshot.cameraOff;

    this.snapshot.localStream?.getVideoTracks().forEach((track) => {
      track.enabled = !cameraOff;
    });

    this.update({ cameraOff });
    this.sendState();
  }

  /** Tell the other side about mute / camera / screen. */
  private sendState() {
    if (this.snapshot.phase !== "connecting" && this.snapshot.phase !== "active") {
      return;
    }

    void this.send("state", {
      muted: this.snapshot.muted,
      cameraOff: this.snapshot.cameraOff,
      screen: this.snapshot.screenSharing,
    });
  }

  /** Start or stop sharing my screen. Resolves with an error or null. */
  async toggleScreenShare(): Promise<string | null> {
    if (this.snapshot.screenSharing) {
      await this.stopScreenShare();
      return null;
    }

    const peer = this.peer;
    const sender = peer ? getVideoSender(peer) : null;

    if (!peer || !sender || (this.snapshot.phase !== "active" && this.snapshot.phase !== "connecting")) {
      return "Screen sharing starts once the call is connected.";
    }

    let screen: MediaStream;

    try {
      screen = await (this.options.getDisplayMedia ?? openScreen)();
    } catch (error) {
      return describeScreenError(error);
    }

    const track = screen.getVideoTracks()[0];

    if (!track || this.peer !== peer) {
      screen.getTracks().forEach((item) => item.stop());
      return null;
    }

    // The browser's own "Stop sharing" button.
    track.onended = () => {
      if (this.snapshot.screenStream === screen) {
        void this.stopScreenShare();
      }
    };

    try {
      await sender.replaceTrack(track);
    } catch (error) {
      console.error("Failed to share screen:", error);
      screen.getTracks().forEach((item) => item.stop());
      return "Could not share your screen.";
    }

    this.update({ screenSharing: true, screenStream: screen });
    this.sendState();
    return null;
  }

  private async stopScreenShare() {
    const screen = this.snapshot.screenStream;

    screen?.getTracks().forEach((track) => track.stop());

    const sender = this.peer ? getVideoSender(this.peer) : null;
    const camera = this.snapshot.localStream?.getVideoTracks()[0] ?? null;

    await sender?.replaceTrack(camera).catch(() => undefined);

    this.update({ screenSharing: false, screenStream: null });
    this.sendState();
  }

  /** The page is closing: tell the other side without waiting. */
  endForUnload(sendBeacon: (signal: OutgoingSignal) => void) {
    const { callId, conversationId, peerId, phase } = this.snapshot;

    if (!this.busy || !callId || !conversationId || !peerId) {
      return;
    }

    sendBeacon({
      conversationId,
      callId,
      toUserId: peerId,
      kind: phase === "incoming" ? "decline" : "end",
    });
  }

  /* ----------------------------------------------------------
   * Signals from the other person (Realtime)
   * ---------------------------------------------------------- */

  async handleSignal(signal: IncomingSignal) {
    if (this.disposed || signal.from_user_id === this.options.userId) {
      return;
    }

    const isCurrent = signal.call_id === this.snapshot.callId;

    switch (signal.kind) {
      case "offer": {
        if (isCurrent) {
          return;
        }

        const sdp = readSdp(signal.payload);

        if (!sdp) {
          return;
        }

        if (this.busy || this.options.isBusyElsewhere?.()) {
          void this.send("busy", undefined, {
            callId: signal.call_id,
            conversationId: signal.conversation_id,
            peerId: signal.from_user_id,
          });
          return;
        }

        this.reset();
        this.incomingOfferSdp = sdp;

        this.update({
          ...IDLE_CALL,
          phase: "incoming",
          callId: signal.call_id,
          conversationId: signal.conversation_id,
          peerId: signal.from_user_id,
          video: Boolean((signal.payload as { video?: unknown }).video),
        });

        const callId = signal.call_id;

        // Stop ringing if the caller's "end" never arrives.
        this.ringTimer = setTimeout(() => {
          if (this.snapshot.callId === callId && this.snapshot.phase === "incoming") {
            this.finish("Missed call", false);
          }
        }, (this.options.ringTimeoutMs ?? DEFAULT_RING_TIMEOUT_MS) + 15_000);
        return;
      }

      case "answer": {
        const sdp = readSdp(signal.payload);

        if (!isCurrent || this.snapshot.phase !== "outgoing" || !sdp || !this.peer) {
          return;
        }

        this.clearRingTimer();
        this.update({ phase: "connecting" });

        try {
          await this.peer.setRemoteDescription({ type: "answer", sdp });
          await this.flushRemoteCandidates(signal.call_id);
        } catch (error) {
          console.error("Failed to apply answer:", error);
          this.finish("Call failed", true);
        }
        return;
      }

      case "ice": {
        const candidate = (signal.payload as { candidate?: RTCIceCandidateInit } | null)
          ?.candidate;

        if (!candidate) {
          return;
        }

        if (isCurrent && this.peer?.remoteDescription) {
          await this.addRemoteCandidate(candidate);
          return;
        }

        const buffered = this.remoteCandidates.get(signal.call_id) ?? [];

        if (buffered.length < MAX_BUFFERED_CANDIDATES) {
          buffered.push(candidate);
          this.remoteCandidates.set(signal.call_id, buffered);
        }
        return;
      }

      case "end":
        if (isCurrent && this.busy) {
          this.finish(
            this.snapshot.phase === "incoming" ? "Missed call" : "Call ended",
            false,
          );
        }
        this.remoteCandidates.delete(signal.call_id);
        return;

      case "decline":
        if (isCurrent && this.busy) {
          this.finish("Declined", false);
        }
        return;

      case "busy":
        if (isCurrent && this.snapshot.phase === "outgoing") {
          this.finish("Busy on another call", false);
        }
        return;

      case "state": {
        const state = readMediaState(signal.payload);

        if (isCurrent && state) {
          this.update({
            remoteMuted: state.muted,
            remoteCameraOff: state.cameraOff,
            remoteScreenSharing: state.screen,
          });
        }
        return;
      }

      default:
        return;
    }
  }

  /* ----------------------------------------------------------
   * Teardown
   * ---------------------------------------------------------- */

  private clearRingTimer() {
    if (this.ringTimer) {
      clearTimeout(this.ringTimer);
      this.ringTimer = null;
    }
  }

  /** Stop media and close the connection (keeps the snapshot). */
  private reset() {
    this.clearRingTimer();

    if (this.endedTimer) {
      clearTimeout(this.endedTimer);
      this.endedTimer = null;
    }

    this.snapshot.localStream?.getTracks().forEach((track) => track.stop());
    this.snapshot.screenStream?.getTracks().forEach((track) => track.stop());

    if (this.peer) {
      this.peer.onicecandidate = null;
      this.peer.ontrack = null;
      this.peer.onconnectionstatechange = null;
      this.peer.close();
      this.peer = null;
    }

    if (this.snapshot.callId) {
      this.remoteCandidates.delete(this.snapshot.callId);
    }

    this.incomingOfferSdp = null;
    this.localCandidates = [];
    this.localSdpSent = false;
  }

  /** History entry for a call that reached the other person. */
  private reportEnded(reason: string | null) {
    const { callId, conversationId, peerId, video, outgoing, connectedAt } = this.snapshot;

    if (!callId || !conversationId || !peerId || !(this.offerSent || !outgoing)) {
      return;
    }

    this.offerSent = false;

    try {
      this.options.onCallEnded?.({
        callId,
        conversationId,
        peerId,
        video,
        outgoing,
        connectedAt,
        endedAt: Date.now(),
        reason,
      });
    } catch (error) {
      console.error("onCallEnded failed:", error);
    }
  }

  /**
   * End the call. With a reason, "ended" is shown briefly;
   * notifyPeer sends "end" to the other person first.
   */
  private finish(reason: string | null, notifyPeer: boolean) {
    if (notifyPeer) {
      void this.send("end");
    }

    if (this.snapshot.phase !== "idle" && this.snapshot.phase !== "ended") {
      this.reportEnded(reason);
    }

    const callId = this.snapshot.callId;

    this.reset();

    if (!reason) {
      this.update(IDLE_CALL);
      return;
    }

    this.update({
      ...IDLE_CALL,
      phase: "ended",
      callId,
      conversationId: this.snapshot.conversationId,
      peerId: this.snapshot.peerId,
      video: this.snapshot.video,
      endReason: reason,
    });

    this.endedTimer = setTimeout(() => {
      if (this.snapshot.phase === "ended" && this.snapshot.callId === callId) {
        this.update(IDLE_CALL);
      }
    }, this.options.endedDisplayMs ?? DEFAULT_ENDED_DISPLAY_MS);
  }

  dispose() {
    if (this.busy) {
      void this.send(this.snapshot.phase === "incoming" ? "decline" : "end");
    }

    this.reset();
    this.disposed = true;
  }
}
