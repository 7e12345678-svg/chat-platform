import {
  addVideoSlot,
  describeMediaError,
  describeScreenError,
  getVideoSender,
  openCallMedia,
  openScreen,
  openVideoSlot,
  readMediaState,
} from "./media";
import { RING_TIMEOUT_MS } from "./signal-inbox";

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
 *
 * Dropped connections: "disconnected" is often temporary, so
 * the call is not ended. After a short grace time the caller
 * restarts ICE (a new offer with payload.restart) and the
 * callee answers it. Only if nothing works within
 * reconnectTimeoutMs is the call ended ("Connection lost").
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
  /** The connection dropped; trying to get it back. */
  reconnecting: boolean;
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
  reconnecting: false,
};

export interface CallControllerOptions {
  userId: string;
  /** Resolves with an error message, or null. */
  sendSignal: (signal: OutgoingSignal) => Promise<string | null>;
  onChange: (snapshot: CallSnapshot) => void;
  /** Fixed servers (tests); otherwise loadIceServers, otherwise STUN only. */
  iceServers?: RTCIceServer[];
  /** STUN + TURN relays from the app (lib/calls/ice-config). Must not reject. */
  loadIceServers?: () => Promise<RTCIceServer[]>;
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
  /** "disconnected" this long → ICE restart (ms). */
  disconnectGraceMs?: number;
  /** No connection again within this → end the call (ms). */
  reconnectTimeoutMs?: number;
  /** Never connected this long after answering → recover (ms). */
  connectTimeoutMs?: number;
  /** Restart offer unanswered this long → send another (ms). */
  restartRetryMs?: number;
}

const DEFAULT_RING_TIMEOUT_MS = RING_TIMEOUT_MS;
const DEFAULT_ENDED_DISPLAY_MS = 2_500;
/** Connection errors stay on screen longer so they can be read. */
const ERROR_ENDED_DISPLAY_MS = 6_000;
const DEFAULT_DISCONNECT_GRACE_MS = 3_000;
const DEFAULT_RECONNECT_TIMEOUT_MS = 25_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 20_000;
const DEFAULT_RESTART_RETRY_MS = 8_000;
const MAX_BUFFERED_CANDIDATES = 100;

export const CONNECTION_LOST_MESSAGE =
  "Connection lost. Check your internet and call again.";
export const CONNECT_FAILED_MESSAGE =
  "Couldn't connect the call. The network may be blocking calls; try another Wi-Fi or mobile data.";

/**
 * STUN finds each side's public address; that is enough on
 * most networks. Behind strict NATs (mobile carriers, two
 * devices on one router without hairpinning) media needs a
 * TURN relay: set NEXT_PUBLIC_TURN_URL (comma-separated, e.g.
 * "turn:host:3478?transport=udp,turns:host:443?transport=tcp"),
 * NEXT_PUBLIC_TURN_USERNAME and NEXT_PUBLIC_TURN_CREDENTIAL.
 */
export function getIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  ];

  const turnUrls = (process.env.NEXT_PUBLIC_TURN_URL ?? "")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);

  if (turnUrls.length > 0) {
    servers.push({
      urls: turnUrls,
      username: process.env.NEXT_PUBLIC_TURN_USERNAME,
      credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL,
    });
  }

  return servers;
}

function readSdp(payload: unknown): string | null {
  const sdp = (payload as { sdp?: unknown } | null)?.sdp;
  return typeof sdp === "string" ? sdp : null;
}

/** The ICE username fragment of an SDP (changes on ICE restart). */
function readUfrag(sdp: string | undefined | null): string | null {
  return sdp?.match(/^a=ice-ufrag:(\S+)/m)?.[1] ?? null;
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
  /** A remote description is being applied: buffer ICE meanwhile. */
  private applyingRemote = false;
  /** Caller: an ICE-restart offer is waiting for its answer. */
  private restarting = false;
  private graceTimer: ReturnType<typeof setTimeout> | null = null;
  private recoverTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private restartRetryTimer: ReturnType<typeof setTimeout> | null = null;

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

  private openMedia(video: boolean): Promise<MediaStream> {
    return openCallMedia(video, { width: 1280, height: 720 }, this.options.getUserMedia);
  }

  /** Asked while the microphone opens, so the call doesn't wait for it. */
  private resolveIceServers(): Promise<RTCIceServer[]> {
    if (this.options.iceServers) {
      return Promise.resolve(this.options.iceServers);
    }

    return this.options.loadIceServers
      ? this.options.loadIceServers().catch(() => getIceServers())
      : Promise.resolve(getIceServers());
  }

  private createPeer(stream: MediaStream, iceServers: RTCIceServer[]): RTCPeerConnection {
    const config: RTCConfiguration = { iceServers };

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
        void this.sendIce(candidate);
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

      const state = peer.connectionState;

      if (state === "connected") {
        this.handleConnected();
      } else if (state === "disconnected" || state === "failed") {
        console.warn("[call] connection:", state);
        this.beginRecovery(state);
      }
    };

    this.peer = peer;
    return peer;
  }

  /** Send one local ICE candidate; retry once if the POST fails. */
  private async sendIce(candidate: RTCIceCandidateInit) {
    const callId = this.snapshot.callId;
    let error = await this.send("ice", { candidate });

    if (error && this.snapshot.callId === callId && this.busy) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));

      if (this.snapshot.callId === callId && this.busy) {
        error = await this.send("ice", { candidate });
      }
    }

    if (error) {
      console.warn("[call] ICE candidate not sent:", error);
    }
  }

  private flushLocalCandidates() {
    this.localSdpSent = true;

    const pending = this.localCandidates;
    this.localCandidates = [];

    for (const candidate of pending) {
      void this.sendIce(candidate);
    }
  }

  private async flushRemoteCandidates(callId: string) {
    const pending = this.remoteCandidates.get(callId) ?? [];
    this.remoteCandidates.delete(callId);

    for (const candidate of pending) {
      await this.addRemoteCandidate(candidate);
    }
  }

  /** Apply an offer/answer; ICE arriving meanwhile is buffered. */
  private async applyRemote(
    peer: RTCPeerConnection,
    description: RTCSessionDescriptionInit,
    callId: string,
  ) {
    this.applyingRemote = true;

    try {
      await peer.setRemoteDescription(description);
    } finally {
      this.applyingRemote = false;
    }

    await this.flushRemoteCandidates(callId);
  }

  /** A candidate for an older/newer ICE session than the peer has. */
  private isForOtherSession(candidate: RTCIceCandidateInit): boolean {
    const remoteUfrag = readUfrag(this.peer?.remoteDescription?.sdp);

    return Boolean(
      candidate.usernameFragment && remoteUfrag && candidate.usernameFragment !== remoteUfrag,
    );
  }

  /* ----------------------------------------------------------
   * Connection health: wait, ICE restart, give up
   * ---------------------------------------------------------- */

  private get inCall(): boolean {
    return this.snapshot.phase === "connecting" || this.snapshot.phase === "active";
  }

  private clearRecoveryTimers() {
    for (const timer of [this.graceTimer, this.recoverTimer, this.restartRetryTimer]) {
      if (timer) {
        clearTimeout(timer);
      }
    }

    this.graceTimer = null;
    this.recoverTimer = null;
    this.restartRetryTimer = null;
  }

  private clearConnectTimer() {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  /** Media should start soon after answering; recover if not. */
  private startConnectTimer() {
    this.clearConnectTimer();
    const callId = this.snapshot.callId;

    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;

      if (this.snapshot.callId === callId && this.inCall && !this.snapshot.connectedAt) {
        console.warn("[call] no connection yet: trying an ICE restart");
        this.beginRecovery("failed");
      }
    }, this.options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS);
  }

  private handleConnected() {
    this.clearRecoveryTimers();
    this.clearConnectTimer();
    // Healed on its own: a later drop may restart again (an
    // unanswered restart offer is rolled back then).
    this.restarting = false;

    if (!this.snapshot.connectedAt) {
      this.update({ phase: "active", connectedAt: Date.now(), reconnecting: false });
    } else if (this.snapshot.reconnecting) {
      this.update({ reconnecting: false });
    }
  }

  /**
   * "disconnected" or "failed": don't hang up. Both sides start
   * a deadline; the caller restarts ICE (at once on "failed",
   * after a grace time on "disconnected", which often heals).
   */
  private beginRecovery(state: "disconnected" | "failed") {
    if (!this.inCall || !this.peer) {
      return;
    }

    const callId = this.snapshot.callId;

    if (this.snapshot.connectedAt && !this.snapshot.reconnecting) {
      this.update({ reconnecting: true });
    }

    if (!this.recoverTimer) {
      this.recoverTimer = setTimeout(() => {
        this.recoverTimer = null;

        if (this.snapshot.callId === callId && this.inCall && this.peer?.connectionState !== "connected") {
          console.warn("[call] no connection after waiting: ending the call");
          this.finish(
            this.snapshot.connectedAt ? CONNECTION_LOST_MESSAGE : CONNECT_FAILED_MESSAGE,
            true,
            ERROR_ENDED_DISPLAY_MS,
          );
        }
      }, this.options.reconnectTimeoutMs ?? DEFAULT_RECONNECT_TIMEOUT_MS);
    }

    // Only the caller makes offers, so the two sides never clash.
    if (!this.snapshot.outgoing) {
      return;
    }

    if (state === "failed") {
      if (this.graceTimer) {
        clearTimeout(this.graceTimer);
        this.graceTimer = null;
      }

      if (!this.restarting) {
        void this.restartIce();
      }
      return;
    }

    if (!this.graceTimer && !this.restarting) {
      this.graceTimer = setTimeout(() => {
        this.graceTimer = null;

        if (this.snapshot.callId === callId && this.inCall && this.peer?.connectionState !== "connected") {
          void this.restartIce();
        }
      }, this.options.disconnectGraceMs ?? DEFAULT_DISCONNECT_GRACE_MS);
    }
  }

  /** Caller: new ICE credentials + candidates, same media. */
  private async restartIce() {
    const peer = this.peer;
    const callId = this.snapshot.callId;

    if (!peer || !callId || !this.inCall) {
      return;
    }

    this.restarting = true;

    try {
      // An earlier restart offer was never answered: drop it.
      if (peer.signalingState === "have-local-offer") {
        await peer.setLocalDescription({ type: "rollback" });
      }

      // New candidates belong to the new offer: hold them back.
      this.localSdpSent = false;

      const offer = await peer.createOffer({ iceRestart: true });

      if (this.peer !== peer || this.snapshot.callId !== callId) {
        return;
      }

      await peer.setLocalDescription(offer);
      console.warn("[call] ICE restart: sending a new offer");

      const sendError = await this.send("offer", {
        sdp: offer.sdp,
        video: this.snapshot.video,
        restart: true,
      });

      if (this.peer !== peer || this.snapshot.callId !== callId) {
        return;
      }

      if (sendError) {
        console.warn("[call] ICE restart offer not sent:", sendError);
      }

      this.flushLocalCandidates();
    } catch (error) {
      console.warn("[call] ICE restart failed:", error);
      this.localSdpSent = true;
    }

    // Unanswered (signal lost, peer slow): try again.
    if (this.restartRetryTimer) {
      clearTimeout(this.restartRetryTimer);
    }

    this.restartRetryTimer = setTimeout(() => {
      this.restartRetryTimer = null;

      if (
        this.peer === peer &&
        this.snapshot.callId === callId &&
        this.inCall &&
        peer.connectionState !== "connected"
      ) {
        void this.restartIce();
      }
    }, this.options.restartRetryMs ?? DEFAULT_RESTART_RETRY_MS);
  }

  /** Callee: answer the caller's ICE-restart offer. */
  private async answerRestart(sdp: string, callId: string) {
    const peer = this.peer;

    if (!peer || !this.inCall) {
      return;
    }

    try {
      await this.applyRemote(peer, { type: "offer", sdp }, callId);

      if (this.peer !== peer || this.snapshot.callId !== callId) {
        return;
      }

      openVideoSlot(peer);
      this.localSdpSent = false;

      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);

      const sendError = await this.send("answer", { sdp: answer.sdp });

      if (sendError) {
        console.warn("[call] ICE restart answer not sent:", sendError);
      }

      this.flushLocalCandidates();
    } catch (error) {
      console.warn("[call] Could not answer the ICE restart:", error);
      this.localSdpSent = true;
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

    const iceServersReady = this.resolveIceServers();
    let stream: MediaStream;

    try {
      stream = await this.openMedia(video);
    } catch (error) {
      this.reset();
      this.update(IDLE_CALL);
      return describeMediaError(error, video);
    }

    const iceServers = await iceServersReady;

    // Cancelled while the permission prompt was open.
    if (this.snapshot.callId !== callId) {
      stream.getTracks().forEach((track) => track.stop());
      return null;
    }

    this.update({ localStream: stream });

    try {
      const peer = this.createPeer(stream, iceServers);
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

    const iceServersReady = this.resolveIceServers();
    let stream: MediaStream;

    try {
      stream = await this.openMedia(video);
    } catch (error) {
      void this.send("decline");
      this.finish(null, false);
      return describeMediaError(error, video);
    }

    const iceServers = await iceServersReady;

    // The caller hung up while the permission prompt was open.
    if (this.snapshot.callId !== callId) {
      stream.getTracks().forEach((track) => track.stop());
      return null;
    }

    this.update({ localStream: stream });

    try {
      const peer = this.createPeer(stream, iceServers);
      await this.applyRemote(peer, { type: "offer", sdp: offerSdp }, callId);
      openVideoSlot(peer);

      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);

      const sendError = await this.send("answer", { sdp: answer.sdp });

      if (sendError) {
        this.finish(null, false);
        return sendError;
      }

      this.flushLocalCandidates();
      this.startConnectTimer();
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

  /**
   * The page is closing: tell the other side without waiting. Not
   * while it only rings: my phone may be ringing too.
   */
  endForUnload(sendBeacon: (signal: OutgoingSignal) => void) {
    const { callId, conversationId, peerId, phase } = this.snapshot;

    if (!this.busy || phase === "incoming" || !callId || !conversationId || !peerId) {
      return;
    }

    sendBeacon({
      conversationId,
      callId,
      toUserId: peerId,
      kind: "end",
    });
  }

  /* ----------------------------------------------------------
   * Signals from the other person (Realtime)
   * ---------------------------------------------------------- */

  async handleSignal(signal: IncomingSignal) {
    if (this.disposed) {
      return;
    }

    const isCurrent = signal.call_id === this.snapshot.callId;

    if (signal.from_user_id === this.options.userId) {
      // I answered or declined on another device: stop ringing here.
      // (On the device I used, it isn't ringing any more.)
      if (
        isCurrent &&
        this.snapshot.phase === "incoming" &&
        (signal.kind === "answer" || signal.kind === "decline")
      ) {
        this.finish(null, false);
      }
      return;
    }

    switch (signal.kind) {
      case "offer": {
        const sdp = readSdp(signal.payload);

        if (!sdp) {
          return;
        }

        if (isCurrent) {
          // The caller restarts ICE after a dropped connection.
          if ((signal.payload as { restart?: unknown }).restart && !this.snapshot.outgoing) {
            await this.answerRestart(sdp, signal.call_id);
          }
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
        const peer = this.peer;

        if (!isCurrent || !sdp || !peer) {
          return;
        }

        // Answer to an ICE-restart offer (only the caller offers).
        if (this.inCall) {
          if (!this.snapshot.outgoing || peer.signalingState !== "have-local-offer") {
            return;
          }

          try {
            await this.applyRemote(peer, { type: "answer", sdp }, signal.call_id);
            this.restarting = false;
          } catch (error) {
            console.warn("[call] Could not apply the ICE restart answer:", error);
          }
          return;
        }

        if (this.snapshot.phase !== "outgoing") {
          return;
        }

        this.clearRingTimer();
        this.update({ phase: "connecting" });

        try {
          await this.applyRemote(peer, { type: "answer", sdp }, signal.call_id);
          this.startConnectTimer();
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

        if (
          isCurrent &&
          this.peer?.remoteDescription &&
          !this.applyingRemote &&
          !this.isForOtherSession(candidate)
        ) {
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
        // Once answered, a "decline" is from another of their devices
        // that was still ringing.
        if (isCurrent && this.snapshot.phase === "outgoing") {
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
    this.clearRecoveryTimers();
    this.clearConnectTimer();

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
    this.applyingRemote = false;
    this.restarting = false;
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
  private finish(reason: string | null, notifyPeer: boolean, displayMs?: number) {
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
    }, displayMs ?? this.options.endedDisplayMs ?? DEFAULT_ENDED_DISPLAY_MS);
  }

  dispose() {
    if (this.busy && this.snapshot.phase !== "incoming") {
      void this.send("end");
    }

    this.reset();
    this.disposed = true;
  }
}
