import { loadIceServers } from "@/lib/calls/ice-config";
import { describeMediaError, openCallMedia, type GetUserMedia } from "@/lib/calls/media";
import { liveRequest } from "@/lib/live/live-client";
import type { UploadedPart } from "@/lib/live/r2";
import { LiveRecording, pickRecordingMime } from "@/lib/live/recording";
import { createRecordingMirror, type RecordingMirror } from "@/lib/live/recording-mirror";
import { LIVE_HEARTBEAT_MS, LIVE_MAX_MS, LIVE_WARN_MS, type ApiLive } from "@/lib/live/shared";

/* ============================================================
 * GOING LIVE (browser)
 *
 * preview → starting → live ⇄ reconnecting → ending → ended
 *
 * - The camera and microphone go to Cloudflare's video server
 *   (two send-only tracks); viewers pull them from there.
 * - At the same time a canvas copy of the camera is recorded
 *   and uploaded in parts (LiveRecording), so switching or
 *   turning off the camera never breaks the file.
 * - A heartbeat every 15 s keeps the live going and brings the
 *   viewer count. A warning at 55 minutes, the end at 60.
 * - A short network drop doesn't end it: after 5 s without a
 *   connection the camera is published again; after 30 s the
 *   live ends.
 * - End lets the camera go at once ("ending"); the last parts of
 *   the recording upload after, with the heartbeat still going.
 *   Closing the page tells the server (sendBeacon).
 * ============================================================ */

export type LiveHostPhase = "idle" | "preview" | "starting" | "live" | "reconnecting" | "ending" | "ended" | "error";

export interface LiveHostSnapshot {
  phase: LiveHostPhase;
  stream: MediaStream | null;
  live: ApiLive | null;
  viewerCount: number;
  muted: boolean;
  cameraOff: boolean;
  facing: "user" | "environment";
  /** on: being saved; off: not saved; failed: stopped saving. */
  recording: "on" | "off" | "failed";
  /** Five minutes left. */
  warn: boolean;
  error: string | null;
}

export const IDLE_LIVE_HOST: LiveHostSnapshot = {
  phase: "idle",
  stream: null,
  live: null,
  viewerCount: 0,
  muted: false,
  cameraOff: false,
  facing: "user",
  recording: "off",
  warn: false,
  error: null,
};

export const LIVE_LOST_MESSAGE = "Lost connection. The live has ended.";
const START_FAILED = "Could not start the live. Please try again.";

const CAMERA_SIZE = { width: 1280, height: 720 };
const ICE_WAIT_MS = 2000;
const DISCONNECT_GRACE_MS = 5000;
const GIVE_UP_MS = 30_000;
const RETRY_MS = 3000;

export interface LiveHostDeps {
  fetcher?: typeof fetch;
  getUserMedia?: GetUserMedia;
  createPeer?: (config: RTCConfiguration) => RTCPeerConnection;
  Recording?: typeof LiveRecording;
  mirrorForRecording?: (stream: MediaStream) => RecordingMirror;
  /** MediaRecorder.isTypeSupported (tests pass their own). */
  isTypeSupported?: (type: string) => boolean;
  loadIce?: () => Promise<RTCIceServer[]>;
}

interface StartAnswer {
  live: ApiLive;
  answer: string;
  recording: boolean;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function stopTracks(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

/** Resolves when ICE gathering is done, or after 2 s. */
function iceGathered(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === "complete") return Promise.resolve();

  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      peer.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => {
      if (peer.iceGatheringState === "complete") done();
    };
    const timer = setTimeout(done, ICE_WAIT_MS);
    peer.addEventListener("icegatheringstatechange", check);
  });
}

export class LiveHostController {
  private snapshot: LiveHostSnapshot = IDLE_LIVE_HOST;
  private readonly listeners = new Set<(snapshot: LiveHostSnapshot) => void>();
  private readonly fetcher: typeof fetch;

  private camera: MediaStream | null = null;
  private peer: RTCPeerConnection | null = null;
  private audioTransceiver: RTCRtpTransceiver | null = null;
  private videoTransceiver: RTCRtpTransceiver | null = null;
  private recording: LiveRecording | null = null;
  private mirror: RecordingMirror | null = null;
  private wakeLock: { release(): Promise<void> } | null = null;

  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private warnTimer: ReturnType<typeof setTimeout> | null = null;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private giveUpTimer: ReturnType<typeof setTimeout> | null = null;

  private republishing = false;
  private ending = false;
  private disposed = false;

  constructor(private readonly deps: LiveHostDeps = {}) {
    this.fetcher = deps.fetcher ?? ((input, init) => fetch(input, init));
  }

  get current(): LiveHostSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: LiveHostSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<LiveHostSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener(this.snapshot));
  }

  private get liveId() {
    return this.snapshot.live?.id ?? null;
  }

  /* ---------------- camera ---------------- */

  async openPreview(): Promise<void> {
    if (this.camera) return;

    try {
      const stream = await openCallMedia(true, CAMERA_SIZE, this.deps.getUserMedia);

      if (this.disposed) {
        stopTracks(stream);
        return;
      }

      this.camera = stream;
      this.set({ phase: "preview", stream, facing: "user", error: null });
    } catch (error) {
      this.set({ phase: "error", error: describeMediaError(error, true) });
    }
  }

  async switchCamera(): Promise<void> {
    const camera = this.camera;
    if (!camera) return;

    const facing = this.snapshot.facing === "user" ? "environment" : "user";
    const open: GetUserMedia =
      this.deps.getUserMedia ?? ((constraints) => navigator.mediaDevices.getUserMedia(constraints));
    const old = camera.getVideoTracks()[0] ?? null;
    const video = (wanted: "user" | "environment") => ({
      audio: false,
      video: { width: { ideal: CAMERA_SIZE.width }, height: { ideal: CAMERA_SIZE.height }, facingMode: { ideal: wanted } },
    });

    // Phones often can't open two cameras at once.
    old?.stop();

    let track: MediaStreamTrack | null = null;
    let error: string | null = null;

    try {
      track = (await open(video(facing))).getVideoTracks()[0] ?? null;
    } catch (cause) {
      error = describeMediaError(cause, true);
    }

    const useFacing = track ? facing : this.snapshot.facing;

    if (!track) {
      // Back to the camera we had.
      track = (await open(video(useFacing)).catch(() => null))?.getVideoTracks()[0] ?? null;
    }

    if (this.disposed || this.camera !== camera) {
      track?.stop();
      return;
    }

    if (track) track.enabled = !this.snapshot.cameraOff;

    await this.videoTransceiver?.sender.replaceTrack(track).catch(() => {});
    this.mirror?.setVideo(track);
    this.camera = new MediaStream([...camera.getAudioTracks(), ...(track ? [track] : [])]);
    this.set({ stream: this.camera, facing: useFacing, error });
  }

  setMuted(muted: boolean) {
    this.camera?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
    this.set({ muted });
  }

  setCameraOff(off: boolean) {
    this.camera?.getVideoTracks().forEach((track) => {
      track.enabled = !off;
    });
    this.set({ cameraOff: off });
  }

  /* ---------------- going live ---------------- */

  private newPeer(iceServers: RTCIceServer[]): RTCPeerConnection {
    const create = this.deps.createPeer ?? ((config: RTCConfiguration) => new RTCPeerConnection(config));
    const peer = create({ iceServers, bundlePolicy: "max-bundle" });
    const camera = this.camera;

    this.audioTransceiver = peer.addTransceiver(camera?.getAudioTracks()[0] ?? "audio", { direction: "sendonly" });
    this.videoTransceiver = peer.addTransceiver(camera?.getVideoTracks()[0] ?? "video", { direction: "sendonly" });
    peer.addEventListener("connectionstatechange", () => this.onConnectionState(peer));
    this.peer = peer;

    return peer;
  }

  private async offer(peer: RTCPeerConnection): Promise<{ sdp: string; mids: { audio: string; video: string } }> {
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await iceGathered(peer);

    return {
      sdp: peer.localDescription?.sdp ?? offer.sdp ?? "",
      mids: { audio: this.audioTransceiver?.mid ?? "0", video: this.videoTransceiver?.mid ?? "1" },
    };
  }

  private loadIce(): Promise<RTCIceServer[]> {
    return this.deps.loadIce ? this.deps.loadIce() : loadIceServers(this.fetcher);
  }

  /** Error text, or null once live. */
  async goLive(title: string): Promise<string | null> {
    if (!this.camera || this.snapshot.phase !== "preview") return START_FAILED;

    this.set({ phase: "starting", error: null });

    let peer: RTCPeerConnection | null = null;

    try {
      peer = this.newPeer(await this.loadIce());
      const { sdp, mids } = await this.offer(peer);
      const isTypeSupported =
        this.deps.isTypeSupported ??
        (typeof MediaRecorder === "undefined" ? () => false : (type: string) => MediaRecorder.isTypeSupported(type));
      const mime = pickRecordingMime(isTypeSupported);

      const result = await liveRequest<StartAnswer>(this.fetcher, "/api/lives", "POST", { title, offer: sdp, mids, mime });

      if (!result.ok || !result.data) {
        return this.backToPreview(peer, result.message ?? START_FAILED);
      }

      const { live, answer, recording } = result.data;

      try {
        await peer.setRemoteDescription({ type: "answer", sdp: answer });
      } catch {
        await liveRequest(this.fetcher, `/api/lives/${live.id}/end`, "POST", {});
        return this.backToPreview(peer, START_FAILED);
      }

      if (this.disposed) {
        await liveRequest(this.fetcher, `/api/lives/${live.id}/end`, "POST", {});
        return null;
      }

      this.set({ live });

      let saving: LiveHostSnapshot["recording"] = "off";

      if (recording && mime) {
        this.mirror = (this.deps.mirrorForRecording ?? createRecordingMirror)(this.camera);
        const Recording = this.deps.Recording ?? LiveRecording;
        this.recording = new Recording(this.mirror.stream, mime, (partNumber) => this.signPart(partNumber), {
          onFailed: () => this.set({ recording: "failed" }),
        });
        this.recording.start();
        saving = this.recording.failed ? "failed" : "on";
      }

      this.set({ phase: "live", viewerCount: 0, recording: saving, warn: false, error: null });
      this.startTimers();
      void this.keepScreenOn();

      return null;
    } catch {
      return this.backToPreview(peer, START_FAILED);
    }
  }

  private backToPreview(peer: RTCPeerConnection | null, message: string): string {
    peer?.close();
    if (this.peer === peer) this.peer = null;
    this.set({ phase: "preview", live: null, error: message });
    return message;
  }

  private async signPart(partNumber: number): Promise<string> {
    const result = await liveRequest<{ url: string }>(this.fetcher, `/api/lives/${this.liveId}/parts`, "POST", {
      partNumber,
    });

    if (!result.ok || !result.data?.url) throw new Error(result.message ?? "Could not save the live");
    return result.data.url;
  }

  private startTimers() {
    this.heartbeatTimer = setInterval(() => void this.beat(), LIVE_HEARTBEAT_MS);
    this.warnTimer = setTimeout(() => this.set({ warn: true }), LIVE_WARN_MS);
    this.endTimer = setTimeout(() => void this.end(), LIVE_MAX_MS);

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisible);
    }

    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", this.onPageHide);
    }
  }

  /** The tab is closing: the server ends the live and keeps what's saved. */
  private readonly onPageHide = () => {
    const liveId = this.liveId;
    if (!liveId || this.ending || typeof navigator === "undefined" || typeof navigator.sendBeacon !== "function") return;

    navigator.sendBeacon(`/api/lives/${liveId}/end`, new Blob(["{}"], { type: "application/json" }));
  };

  private clearTimers() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    for (const timer of [this.warnTimer, this.endTimer, this.disconnectTimer, this.giveUpTimer]) {
      if (timer) clearTimeout(timer);
    }
    this.heartbeatTimer = this.warnTimer = this.endTimer = this.disconnectTimer = this.giveUpTimer = null;

    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisible);
    }

    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", this.onPageHide);
    }
  }

  private async beat() {
    const liveId = this.liveId;
    if (!liveId || this.ending) return;

    const result = await liveRequest<{ status: "live" | "ended"; viewerCount: number }>(
      this.fetcher,
      `/api/lives/${liveId}/heartbeat`,
      "POST",
    );

    if (this.ending || this.liveId !== liveId) return;

    if (result.data?.status === "ended" || result.status === 404) {
      this.endedByServer();
      return;
    }

    if (result.ok && result.data) this.set({ viewerCount: result.data.viewerCount });
  }

  /* ---------------- the screen stays on ---------------- */

  private readonly onVisible = () => {
    if (document.visibilityState === "visible" && !this.ending) void this.keepScreenOn();
  };

  private async keepScreenOn() {
    const wakeLock = (
      typeof navigator === "undefined"
        ? undefined
        : (navigator as { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock
    );

    if (!wakeLock || typeof document === "undefined" || document.visibilityState !== "visible") return;

    try {
      this.wakeLock = await wakeLock.request("screen");
    } catch {
      // Low battery or not allowed: the live goes on anyway.
    }
  }

  /* ---------------- network drops ---------------- */

  private onConnectionState(peer: RTCPeerConnection) {
    if (peer !== this.peer || this.ending || !this.liveId) return;

    const state = peer.connectionState;

    if (state === "connected") {
      if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;

      if (this.snapshot.phase === "reconnecting") {
        if (this.giveUpTimer) clearTimeout(this.giveUpTimer);
        this.giveUpTimer = null;
        this.set({ phase: "live" });
      }
      return;
    }

    if (state === "failed") {
      this.beginReconnect();
      return;
    }

    if (state === "disconnected" && !this.disconnectTimer) {
      this.disconnectTimer = setTimeout(() => {
        this.disconnectTimer = null;
        if (this.peer === peer && peer.connectionState !== "connected") this.beginReconnect();
      }, DISCONNECT_GRACE_MS);
    }
  }

  private beginReconnect() {
    if (this.ending || !this.liveId) return;

    if (this.snapshot.phase !== "reconnecting") {
      this.set({ phase: "reconnecting" });
      this.giveUpTimer = setTimeout(() => void this.end(LIVE_LOST_MESSAGE), GIVE_UP_MS);
    }

    if (!this.republishing) void this.republishUntilDone();
  }

  private async republishUntilDone() {
    this.republishing = true;

    while (this.snapshot.phase === "reconnecting" && !this.ending) {
      if (await this.republish()) break;
      await wait(RETRY_MS);
    }

    this.republishing = false;
  }

  /** True when done (published again, or the live is over). */
  private async republish(): Promise<boolean> {
    const liveId = this.liveId;
    if (!liveId) return true;

    this.peer?.close();

    try {
      const peer = this.newPeer(await this.loadIce());
      const { sdp, mids } = await this.offer(peer);
      const result = await liveRequest<{ answer: string }>(this.fetcher, `/api/lives/${liveId}`, "PUT", { offer: sdp, mids });

      if (this.peer !== peer || this.ending) return true;

      if (result.status === 410 || result.status === 404) {
        this.endedByServer();
        return true;
      }

      if (!result.ok || !result.data) return false;

      await peer.setRemoteDescription({ type: "answer", sdp: result.data.answer });
      return true;
    } catch {
      return false;
    }
  }

  /* ---------------- the end ---------------- */

  /** Ends the live: saves the recording's last part, then tells the server. */
  async end(reason: string | null = null): Promise<void> {
    if (this.ending) return;

    const liveId = this.liveId;

    if (!liveId || this.snapshot.phase === "ended") {
      this.release();
      if (this.snapshot.phase !== "idle") this.set({ phase: "ended" });
      return;
    }

    this.ending = true;
    this.clearTimers();

    // The recorder's last piece needs the camera: stop it first,
    // then nobody sees the camera any more.
    const recording = this.recording;
    if (recording) await recording.stop();
    this.release();
    this.set({ phase: "ending", stream: null, warn: false });

    let parts: UploadedPart[] | undefined;
    let saving = this.snapshot.recording;

    if (recording) {
      // While the last parts upload, the server must not take the
      // host for gone (it would end the live without them).
      const keepAlive = setInterval(
        () => void liveRequest(this.fetcher, `/api/lives/${liveId}/heartbeat`, "POST"),
        LIVE_HEARTBEAT_MS,
      );

      try {
        parts = await recording.finish();
      } finally {
        clearInterval(keepAlive);
      }

      if (parts.length === 0) saving = "off";
    }

    await liveRequest(this.fetcher, `/api/lives/${liveId}/end`, "POST", parts === undefined ? {} : { parts });

    this.set({ phase: "ended", warn: false, recording: saving, error: reason });
  }

  /** The server ended it (host silent too long, or past the hour). */
  private endedByServer() {
    if (this.ending) return;

    this.ending = true;
    this.clearTimers();
    this.recording?.cancel();
    this.release();
    this.set({ phase: "ended", warn: false });
  }

  /** Lets go of the camera, the connection and the screen lock. */
  private release() {
    this.clearTimers();
    this.peer?.close();
    this.peer = null;
    this.mirror?.stop();
    this.mirror = null;
    stopTracks(this.camera);
    this.camera = null;
    void this.wakeLock?.release().catch(() => {});
    this.wakeLock = null;
  }

  /** The screen closed: end a live in progress, free everything. */
  dispose() {
    this.disposed = true;

    if (this.liveId && !this.ending && this.snapshot.phase !== "ended") {
      void this.end();
    } else if (!this.ending) {
      this.release();
    }

    this.listeners.clear();
  }
}
