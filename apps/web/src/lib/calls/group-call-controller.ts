import { getIceServers, type IncomingSignal, type OutgoingSignal } from "./call-controller";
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

/* ============================================================
 * GROUP CALLS (mesh WebRTC, 2–8 people)
 * ============================================================
 *
 * Every participant has one RTCPeerConnection per other
 * participant. Whoever joins sends an offer to everyone already
 * in the call; people already in the call only answer.
 *
 * If two people join at the same moment and offer each other,
 * the one with the larger user id drops its own offer and
 * answers the other's (so exactly one connection survives).
 *
 * All group signals carry payload.group = true and the group
 * call id, so they never reach the 1:1 controller.
 *
 * A dropped connection ("disconnected" / "failed") doesn't
 * remove the person at once: whoever made the first offer
 * makes a fresh connection (a new offer, which the other side
 * already answers by replacing its old one). Only if they
 * aren't back within reconnectTimeoutMs are they dropped.
 * ============================================================ */

export interface GroupPeer {
  userId: string;
  stream: MediaStream | null;
  connected: boolean;
  muted: boolean;
  cameraOff: boolean;
  screen: boolean;
}

export type GroupCallPhase = "idle" | "joining" | "active" | "ended";

export interface GroupCallSnapshot {
  phase: GroupCallPhase;
  callId: string | null;
  conversationId: string | null;
  video: boolean;
  localStream: MediaStream | null;
  screenStream: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
  screenSharing: boolean;
  peers: GroupPeer[];
  joinedAt: number | null;
  endReason: string | null;
}

export const IDLE_GROUP_CALL: GroupCallSnapshot = {
  phase: "idle",
  callId: null,
  conversationId: null,
  video: false,
  localStream: null,
  screenStream: null,
  muted: false,
  cameraOff: false,
  screenSharing: false,
  peers: [],
  joinedAt: null,
  endReason: null,
};

export interface GroupCallApi {
  /** Register me in the call; returns who is already in it. */
  join: (callId: string) => Promise<{ ok: true; otherIds: string[] } | { ok: false; message: string }>;
  /** false when the call is over. */
  heartbeat: (callId: string) => Promise<boolean>;
  leave: (callId: string) => Promise<void>;
}

export interface GroupCallControllerOptions {
  userId: string;
  sendSignal: (signal: OutgoingSignal) => Promise<string | null>;
  api: GroupCallApi;
  onChange: (snapshot: GroupCallSnapshot) => void;
  isBusyElsewhere?: () => boolean;
  /** Fixed servers (tests); otherwise loadIceServers, otherwise STUN only. */
  iceServers?: RTCIceServer[];
  /** STUN + TURN relays from the app (lib/calls/ice-config). Must not reject. */
  loadIceServers?: () => Promise<RTCIceServer[]>;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  getDisplayMedia?: () => Promise<MediaStream>;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
  heartbeatMs?: number;
  endedDisplayMs?: number;
  /** "disconnected" this long → reconnect (ms). */
  disconnectGraceMs?: number;
  /** Not back within this → drop the person (ms). */
  reconnectTimeoutMs?: number;
}

const DEFAULT_DISCONNECT_GRACE_MS = 3_000;
const DEFAULT_RECONNECT_TIMEOUT_MS = 25_000;

/** Timers for one person whose connection dropped. */
interface Recovery {
  deadline: ReturnType<typeof setTimeout>;
  grace: ReturnType<typeof setTimeout> | null;
}

interface PeerEntry {
  userId: string;
  pc: RTCPeerConnection;
  initiator: boolean;
  stream: MediaStream | null;
  connected: boolean;
  localSdpSent: boolean;
  localCandidates: RTCIceCandidateInit[];
  remoteCandidates: RTCIceCandidateInit[];
  muted: boolean;
  cameraOff: boolean;
  screen: boolean;
}

const MAX_BUFFERED_CANDIDATES = 100;

function readSdp(payload: unknown): string | null {
  const sdp = (payload as { sdp?: unknown } | null)?.sdp;
  return typeof sdp === "string" ? sdp : null;
}

function mediaError(error: unknown, video: boolean): string {
  const name = (error as { name?: unknown } | null)?.name;

  if (name === "NotAllowedError" || name === "SecurityError") {
    return video ? "Allow camera and microphone access to join." : "Allow microphone access to join.";
  }

  return describeMediaError(error, video);
}

export class GroupCallController {
  private snapshot: GroupCallSnapshot = IDLE_GROUP_CALL;
  private peers = new Map<string, PeerEntry>();
  private recoveries = new Map<string, Recovery>();
  /** Signals that arrived before my media was ready. */
  private pending: IncomingSignal[] = [];
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private endedTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(private readonly options: GroupCallControllerOptions) {}

  getSnapshot() {
    return this.snapshot;
  }

  get busy() {
    return this.snapshot.phase === "joining" || this.snapshot.phase === "active";
  }

  private update(patch: Partial<GroupCallSnapshot>) {
    if (this.disposed) return;

    this.snapshot = { ...this.snapshot, ...patch };
    this.options.onChange(this.snapshot);
  }

  private publishPeers() {
    this.update({
      peers: [...this.peers.values()].map((entry) => ({
        userId: entry.userId,
        stream: entry.stream,
        connected: entry.connected,
        muted: entry.muted,
        cameraOff: entry.cameraOff,
        screen: entry.screen,
      })),
    });
  }

  private send(toUserId: string, kind: OutgoingSignal["kind"], payload: Record<string, unknown> = {}) {
    const { callId, conversationId } = this.snapshot;

    if (!callId || !conversationId) {
      return Promise.resolve("No active call");
    }

    return this.options.sendSignal({
      conversationId,
      callId,
      toUserId,
      kind,
      payload: { ...payload, group: true },
    });
  }

  private stateFor() {
    return {
      muted: this.snapshot.muted,
      cameraOff: this.snapshot.cameraOff,
      screen: this.snapshot.screenSharing,
    };
  }

  /* ----------------------------------------------------------
   * Join / leave
   * ---------------------------------------------------------- */

  /** Join a running group call. Resolves with an error, or null. */
  async join(callId: string, conversationId: string, video: boolean): Promise<string | null> {
    if (this.busy) {
      return this.snapshot.callId === callId ? null : "You are already in a call.";
    }

    if (this.options.isBusyElsewhere?.()) {
      return "You are already in a call.";
    }

    this.teardown();
    this.update({ ...IDLE_GROUP_CALL, phase: "joining", callId, conversationId, video });

    let stream: MediaStream;

    try {
      // Smaller video: everyone sends to everyone.
      stream = await openCallMedia(video, { width: 640, height: 480 }, this.options.getUserMedia);
    } catch (error) {
      this.update(IDLE_GROUP_CALL);
      return mediaError(error, video);
    }

    if (this.snapshot.callId !== callId) {
      stream.getTracks().forEach((track) => track.stop());
      return null;
    }

    this.update({ localStream: stream });

    const joined = await this.options.api.join(callId).catch(() => ({
      ok: false as const,
      message: "Could not join the call.",
    }));

    if (this.snapshot.callId !== callId) {
      return null;
    }

    if (!joined.ok) {
      this.teardown();
      this.update(IDLE_GROUP_CALL);
      return joined.message;
    }

    this.update({ phase: "active", joinedAt: Date.now() });

    // I'm the newcomer: I call everyone already here.
    for (const otherId of joined.otherIds) {
      if (otherId !== this.options.userId) {
        void this.connect(otherId, true);
      }
    }

    // Offers that arrived while I was getting ready.
    const waiting = this.pending;
    this.pending = [];
    for (const signal of waiting) {
      void this.handleSignal(signal);
    }

    this.heartbeatTimer = setInterval(() => {
      void this.options.api
        .heartbeat(callId)
        .then((alive) => {
          if (!alive && this.snapshot.callId === callId) {
            this.finish("Call ended");
          }
        })
        .catch(() => undefined);
    }, this.options.heartbeatMs ?? 15_000);

    return null;
  }

  leave() {
    if (!this.busy) return;

    const callId = this.snapshot.callId;

    for (const userId of this.peers.keys()) {
      void this.send(userId, "leave");
    }

    if (callId) {
      void this.options.api.leave(callId).catch(() => undefined);
    }

    this.finish("You left the call");
  }

  /** Tab closing: best-effort leave without waiting. */
  leaveForUnload(beacon: (url: string, body: unknown) => void) {
    const { callId, conversationId } = this.snapshot;

    if (!this.busy || !callId || !conversationId) return;

    beacon(`/api/calls/group/${encodeURIComponent(callId)}`, { action: "leave" });

    for (const userId of this.peers.keys()) {
      beacon("/api/calls/signal", {
        conversationId,
        callId,
        toUserId: userId,
        kind: "leave",
        payload: { group: true },
      });
    }
  }

  /* ----------------------------------------------------------
   * Peer connections
   * ---------------------------------------------------------- */

  private async connect(userId: string, initiator: boolean, offerSdp?: string) {
    const stream = this.snapshot.localStream;

    if (!stream) return;

    const iceServers =
      this.options.iceServers ??
      (this.options.loadIceServers ? await this.options.loadIceServers().catch(() => getIceServers()) : getIceServers());

    // Left the call while the servers were loading.
    if (this.snapshot.localStream !== stream) return;

    // A reconnect replaces the old connection but keeps its deadline.
    this.closePeer(userId, { keepRecovery: true });

    const config: RTCConfiguration = { iceServers };
    const pc = this.options.createPeerConnection
      ? this.options.createPeerConnection(config)
      : new RTCPeerConnection(config);

    const entry: PeerEntry = {
      userId,
      pc,
      initiator,
      stream: null,
      connected: false,
      localSdpSent: false,
      localCandidates: [],
      remoteCandidates: [],
      muted: false,
      cameraOff: false,
      screen: false,
    };

    this.peers.set(userId, entry);
    this.publishPeers();

    for (const track of stream.getTracks()) {
      pc.addTrack(track, stream);
    }

    if (initiator) {
      addVideoSlot(pc, stream);
    }

    pc.onicecandidate = (event) => {
      if (!event.candidate || this.peers.get(userId) !== entry) return;

      const candidate = event.candidate.toJSON();

      if (entry.localSdpSent) {
        void this.send(userId, "ice", { candidate });
      } else {
        entry.localCandidates.push(candidate);
      }
    };

    pc.ontrack = (event) => {
      if (this.peers.get(userId) !== entry) return;

      entry.stream =
        event.streams[0] ?? new MediaStream([...(entry.stream?.getTracks() ?? []), event.track]);
      this.publishPeers();
    };

    pc.onconnectionstatechange = () => {
      if (this.peers.get(userId) !== entry) return;

      const state = pc.connectionState;

      if (state === "connected") {
        this.clearRecovery(userId);

        if (!entry.connected) {
          entry.connected = true;
          this.publishPeers();
          void this.send(userId, "state", this.stateFor());
        }
      } else if (state === "disconnected" || state === "failed") {
        console.warn(`[group call] connection to a participant: ${state}`);
        this.recover(entry, state);
      } else if (state === "closed") {
        this.closePeer(userId);
        this.publishPeers();
      }
    };

    try {
      if (initiator) {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await this.send(userId, "offer", { sdp: offer.sdp });
      } else {
        await pc.setRemoteDescription({ type: "offer", sdp: offerSdp! });
        openVideoSlot(pc);
        await this.applyScreenTo(pc);
        await this.flushRemote(entry);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await this.send(userId, "answer", { sdp: answer.sdp });
      }
    } catch (error) {
      console.error("Group call connection failed:", error);
      this.closePeer(userId);
      this.publishPeers();
      return;
    }

    entry.localSdpSent = true;
    const candidates = entry.localCandidates;
    entry.localCandidates = [];
    for (const candidate of candidates) {
      void this.send(userId, "ice", { candidate });
    }
  }

  private async flushRemote(entry: PeerEntry) {
    const candidates = entry.remoteCandidates;
    entry.remoteCandidates = [];

    for (const candidate of candidates) {
      await entry.pc.addIceCandidate(candidate).catch(() => undefined);
    }
  }

  /**
   * The connection to userId dropped. Both sides keep them for
   * reconnectTimeoutMs; the side that offered first reconnects
   * (at once on "failed", after a grace time on "disconnected").
   */
  private recover(entry: PeerEntry, state: "disconnected" | "failed") {
    const { userId } = entry;

    if (entry.connected) {
      entry.connected = false;
      this.publishPeers();
    }

    let recovery = this.recoveries.get(userId);

    if (!recovery) {
      recovery = {
        grace: null,
        deadline: setTimeout(() => {
          this.recoveries.delete(userId);

          if (!this.peers.get(userId)?.connected) {
            console.warn("[group call] a participant did not reconnect: dropping them");
            this.closePeer(userId);
            this.publishPeers();
          }
        }, this.options.reconnectTimeoutMs ?? DEFAULT_RECONNECT_TIMEOUT_MS),
      };
      this.recoveries.set(userId, recovery);
    }

    if (!entry.initiator) return;

    const reconnect = () => {
      const current = this.peers.get(userId);

      if (current === entry && !entry.connected && this.snapshot.phase === "active") {
        void this.connect(userId, true);
      }
    };

    if (recovery.grace) {
      clearTimeout(recovery.grace);
      recovery.grace = null;
    }

    if (state === "failed") {
      reconnect();
    } else {
      const current = recovery;
      current.grace = setTimeout(() => {
        current.grace = null;
        reconnect();
      }, this.options.disconnectGraceMs ?? DEFAULT_DISCONNECT_GRACE_MS);
    }
  }

  private clearRecovery(userId: string) {
    const recovery = this.recoveries.get(userId);

    if (!recovery) return;

    clearTimeout(recovery.deadline);
    if (recovery.grace) clearTimeout(recovery.grace);
    this.recoveries.delete(userId);
  }

  private closePeer(userId: string, options: { keepRecovery?: boolean } = {}) {
    if (!options.keepRecovery) {
      this.clearRecovery(userId);
    }

    const entry = this.peers.get(userId);

    if (!entry) return;

    entry.pc.onicecandidate = null;
    entry.pc.ontrack = null;
    entry.pc.onconnectionstatechange = null;
    entry.pc.close();
    this.peers.delete(userId);
  }

  /* ----------------------------------------------------------
   * Signals from other participants
   * ---------------------------------------------------------- */

  async handleSignal(signal: IncomingSignal) {
    if (this.disposed || signal.from_user_id === this.options.userId) return;

    if (signal.call_id !== this.snapshot.callId || !this.busy) return;

    // Not ready yet: keep offers / candidates for after join().
    if (this.snapshot.phase === "joining") {
      if (this.pending.length < 200) this.pending.push(signal);
      return;
    }

    const fromId = signal.from_user_id;
    const entry = this.peers.get(fromId);

    switch (signal.kind) {
      case "offer": {
        const sdp = readSdp(signal.payload);

        if (!sdp) return;

        // Both offered at once: the larger id gives way.
        if (entry && entry.initiator && !entry.pc.remoteDescription) {
          if (this.options.userId < fromId) return;
        }

        const buffered = entry?.remoteCandidates ?? [];
        await this.connect(fromId, false, sdp);
        const fresh = this.peers.get(fromId);

        if (fresh && buffered.length > 0) {
          fresh.remoteCandidates.push(...buffered);
          await this.flushRemote(fresh);
        }
        return;
      }

      case "answer": {
        const sdp = readSdp(signal.payload);

        if (!sdp || !entry || !entry.initiator || entry.pc.remoteDescription) return;

        try {
          await entry.pc.setRemoteDescription({ type: "answer", sdp });
          await this.flushRemote(entry);
        } catch (error) {
          console.error("Failed to apply group answer:", error);
        }
        return;
      }

      case "ice": {
        const candidate = (signal.payload as { candidate?: RTCIceCandidateInit } | null)?.candidate;

        if (!candidate) return;

        if (entry?.pc.remoteDescription) {
          await entry.pc.addIceCandidate(candidate).catch(() => undefined);
        } else if (entry && entry.remoteCandidates.length < MAX_BUFFERED_CANDIDATES) {
          entry.remoteCandidates.push(candidate);
        }
        return;
      }

      case "state": {
        const state = readMediaState(signal.payload);

        if (entry && state) {
          entry.muted = state.muted;
          entry.cameraOff = state.cameraOff;
          entry.screen = state.screen;
          this.publishPeers();
        }
        return;
      }

      case "leave":
      case "end":
        this.closePeer(fromId);
        this.publishPeers();
        return;

      default:
        return;
    }
  }

  /* ----------------------------------------------------------
   * Mute / camera / screen
   * ---------------------------------------------------------- */

  private broadcastState() {
    for (const userId of this.peers.keys()) {
      void this.send(userId, "state", this.stateFor());
    }
  }

  toggleMute() {
    const muted = !this.snapshot.muted;
    this.snapshot.localStream?.getAudioTracks().forEach((track) => (track.enabled = !muted));
    this.update({ muted });
    this.broadcastState();
  }

  toggleCamera() {
    const cameraOff = !this.snapshot.cameraOff;
    this.snapshot.localStream?.getVideoTracks().forEach((track) => (track.enabled = !cameraOff));
    this.update({ cameraOff });
    this.broadcastState();
  }

  private async applyScreenTo(pc: RTCPeerConnection) {
    const track = this.snapshot.screenStream?.getVideoTracks()[0];

    if (track) {
      await getVideoSender(pc)?.replaceTrack(track).catch(() => undefined);
    }
  }

  async toggleScreenShare(): Promise<string | null> {
    if (this.snapshot.phase !== "active") return null;

    if (this.snapshot.screenSharing) {
      await this.stopScreenShare();
      return null;
    }

    let screen: MediaStream;

    try {
      screen = await (this.options.getDisplayMedia ?? openScreen)();
    } catch (error) {
      return describeScreenError(error);
    }

    const track = screen.getVideoTracks()[0];

    if (!track || this.snapshot.phase !== "active") {
      screen.getTracks().forEach((item) => item.stop());
      return null;
    }

    track.onended = () => {
      if (this.snapshot.screenStream === screen) void this.stopScreenShare();
    };

    this.update({ screenSharing: true, screenStream: screen });

    await Promise.all(
      [...this.peers.values()].map((entry) => getVideoSender(entry.pc)?.replaceTrack(track).catch(() => undefined)),
    );

    this.broadcastState();
    return null;
  }

  private async stopScreenShare() {
    this.snapshot.screenStream?.getTracks().forEach((track) => track.stop());
    const camera = this.snapshot.localStream?.getVideoTracks()[0] ?? null;

    this.update({ screenSharing: false, screenStream: null });

    await Promise.all(
      [...this.peers.values()].map((entry) => getVideoSender(entry.pc)?.replaceTrack(camera).catch(() => undefined)),
    );

    this.broadcastState();
  }

  /* ----------------------------------------------------------
   * Teardown
   * ---------------------------------------------------------- */

  private teardown() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.endedTimer) {
      clearTimeout(this.endedTimer);
      this.endedTimer = null;
    }

    for (const userId of [...this.peers.keys()]) {
      this.closePeer(userId);
    }

    this.snapshot.localStream?.getTracks().forEach((track) => track.stop());
    this.snapshot.screenStream?.getTracks().forEach((track) => track.stop());
    this.pending = [];
  }

  private finish(reason: string) {
    const { callId, conversationId, video } = this.snapshot;

    this.teardown();
    this.update({ ...IDLE_GROUP_CALL, phase: "ended", callId, conversationId, video, endReason: reason });

    this.endedTimer = setTimeout(() => {
      if (this.snapshot.phase === "ended") this.update(IDLE_GROUP_CALL);
    }, this.options.endedDisplayMs ?? 2000);
  }

  dispose() {
    if (this.busy) {
      this.leave();
    }

    this.teardown();
    this.disposed = true;
  }
}
