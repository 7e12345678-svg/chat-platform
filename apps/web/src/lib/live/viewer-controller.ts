import { loadIceServers } from "@/lib/calls/ice-config";
import { liveRequest } from "@/lib/live/live-client";
import { subscribeToLiveComments } from "@/lib/live/live-comments";
import { LIVE_HEARTBEAT_MS, type ApiLive, type ApiLiveComment } from "@/lib/live/shared";

/* ============================================================
 * WATCHING A FRIEND'S LIVE (browser)
 *
 * joining → watching ⇄ reconnecting → ended (or error)
 *
 * - The server checks the audience and opens a session on
 *   Cloudflare's video server pulling the host's tracks; this
 *   browser answers its offer.
 * - Comments, hearts and the end arrive through Realtime.
 * - When the video stops (no new bytes for 10 s, or the
 *   connection failed) it joins again, waiting longer each time,
 *   for as long as the server says the live is on (a host away
 *   for a minute ends it); after 2 minutes without getting back
 *   in, it gives up. The first join is tried the same way.
 * ============================================================ */

export interface LiveViewerSnapshot {
  phase: "joining" | "watching" | "reconnecting" | "ended" | "error";
  stream: MediaStream | null;
  live: ApiLive | null;
  viewerCount: number;
  /** The last 100, oldest first (hearts too). */
  comments: ApiLiveComment[];
  /** Rises with every heart, for the floating hearts. */
  hearts: number;
  error: string | null;
}

export const JOINING_LIVE: LiveViewerSnapshot = {
  phase: "joining",
  stream: null,
  live: null,
  viewerCount: 0,
  comments: [],
  hearts: 0,
  error: null,
};

export const LIVE_LOST = "Lost the live. Please try again.";
const LIVE_ENDED = "This live has ended";
const MAX_COMMENTS = 100;
/** Trying to get back in for longer than this gives up. */
const REJOIN_GIVE_UP_MS = 120_000;
const MAX_REJOIN_WAIT_MS = 10_000;
const STALL_CHECK_MS = 2000;
const STALL_MS = 10_000;
const REJOIN_WAIT_MS = 2000;

export interface LiveViewerDeps {
  fetcher?: typeof fetch;
  createPeer?: (config: RTCConfiguration) => RTCPeerConnection;
  subscribeComments?: typeof subscribeToLiveComments;
  loadIce?: () => Promise<RTCIceServer[]>;
}

interface WatchAnswer {
  sessionId: string;
  offer: string;
  live: ApiLive;
  recentComments: ApiLiveComment[];
}

type Joined = "ok" | "ended" | "refused" | "retry";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class LiveViewerController {
  private snapshot: LiveViewerSnapshot = JOINING_LIVE;
  private readonly listeners = new Set<(snapshot: LiveViewerSnapshot) => void>();
  private readonly fetcher: typeof fetch;

  private liveId: string | null = null;
  private peer: RTCPeerConnection | null = null;
  private comments: { unsubscribe(): void } | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private stallTimer: ReturnType<typeof setInterval> | null = null;
  private lastBytes = 0;
  private lastProgressAt = 0;
  private rejoining = false;
  private done = false;

  constructor(private readonly deps: LiveViewerDeps = {}) {
    this.fetcher = deps.fetcher ?? ((input, init) => fetch(input, init));
  }

  get current(): LiveViewerSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: LiveViewerSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<LiveViewerSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener(this.snapshot));
  }

  /** Error text, or null once watching (or when it already ended). */
  async join(liveId: string): Promise<string | null> {
    this.liveId = liveId;
    this.set({ ...JOINING_LIVE });
    this.comments = (this.deps.subscribeComments ?? subscribeToLiveComments)(liveId, (comment) => this.addComment(comment));

    const { joined, message } = await this.connect();

    if (joined === "retry") {
      await this.rejoin("joining");
    } else if (joined === "ended") {
      this.finish("ended");
    } else if (joined === "refused") {
      this.finish("error", message);
    }

    if (this.done) return this.snapshot.phase === "error" ? this.snapshot.error : null;

    this.heartbeatTimer = setInterval(() => void this.beat(), LIVE_HEARTBEAT_MS);
    this.stallTimer = setInterval(() => void this.checkStall(), STALL_CHECK_MS);
    return null;
  }

  /** Asks the server for the live, then answers Cloudflare's offer. */
  private async connect(): Promise<{ joined: Joined; message: string }> {
    const liveId = this.liveId;
    const result = await liveRequest<WatchAnswer>(this.fetcher, `/api/lives/${liveId}/watch`, "POST");

    if (this.done) return { joined: "refused", message: "" };
    if (result.status === 410 || result.status === 404) return { joined: "ended", message: LIVE_ENDED };
    if (result.status === 403 || result.status === 409) return { joined: "refused", message: result.message ?? LIVE_LOST };
    if (!result.ok || !result.data) return { joined: "retry", message: result.message ?? LIVE_LOST };

    const { sessionId, offer, live, recentComments } = result.data;
    this.peer?.close();

    try {
      const iceServers = await (this.deps.loadIce ? this.deps.loadIce() : loadIceServers(this.fetcher));
      const create = this.deps.createPeer ?? ((config: RTCConfiguration) => new RTCPeerConnection(config));
      const peer = create({ iceServers, bundlePolicy: "max-bundle" });
      const stream = new MediaStream();

      this.peer = peer;
      peer.addEventListener("track", (event) => {
        if (this.peer !== peer) return;
        stream.addTrack((event as RTCTrackEvent).track);
        this.set({ stream });
      });
      peer.addEventListener("connectionstatechange", () => {
        if (this.peer === peer && peer.connectionState === "failed") void this.rejoin();
      });

      await peer.setRemoteDescription({ type: "offer", sdp: offer });
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);

      const answered = await liveRequest(this.fetcher, `/api/lives/${liveId}/watch`, "PUT", {
        sessionId,
        answer: peer.localDescription?.sdp ?? answer.sdp,
      });

      if (this.done || this.peer !== peer) return { joined: "refused", message: "" };
      if (!answered.ok) return { joined: "retry", message: answered.message ?? LIVE_LOST };

      for (const comment of recentComments) this.addComment(comment, false);

      this.lastBytes = 0;
      this.lastProgressAt = Date.now();
      this.set({ phase: "watching", live, viewerCount: live.viewerCount, stream, error: null });

      return { joined: "ok", message: "" };
    } catch {
      return { joined: "retry", message: LIVE_LOST };
    }
  }

  private async rejoin(phase: "joining" | "reconnecting" = "reconnecting") {
    if (this.rejoining || this.done) return;

    this.rejoining = true;
    this.set({ phase });
    const startedAt = Date.now();
    let waitMs = REJOIN_WAIT_MS;

    while (!this.done) {
      await wait(waitMs);
      if (this.done) break;

      const { joined, message } = await this.connect();

      if (joined === "ok") break;
      if (joined === "ended") {
        this.finish("ended");
        break;
      }
      if (joined === "refused") {
        if (!this.done) this.finish("error", message);
        break;
      }
      if (Date.now() - startedAt >= REJOIN_GIVE_UP_MS) {
        this.finish("error", LIVE_LOST);
        break;
      }

      waitMs = Math.min(waitMs * 2, MAX_REJOIN_WAIT_MS);
    }

    this.rejoining = false;
  }

  /** No new video for 10 s: join again. */
  private async checkStall() {
    const peer = this.peer;
    if (!peer || this.done || this.snapshot.phase !== "watching") return;

    let bytes = 0;

    try {
      const stats = await peer.getStats();
      stats.forEach((report: { type?: string; kind?: string; bytesReceived?: number }) => {
        if (report.type === "inbound-rtp" && report.kind === "video") bytes += report.bytesReceived ?? 0;
      });
    } catch {
      return;
    }

    if (this.peer !== peer) return;

    if (bytes > this.lastBytes) {
      this.lastBytes = bytes;
      this.lastProgressAt = Date.now();
      return;
    }

    if (Date.now() - this.lastProgressAt >= STALL_MS) void this.rejoin();
  }

  private async beat() {
    if (this.done || !this.liveId) return;

    const result = await liveRequest<{ status: "live" | "ended"; viewerCount: number }>(
      this.fetcher,
      `/api/lives/${this.liveId}/watch/heartbeat`,
      "POST",
    );

    if (this.done) return;

    if (result.data?.status === "ended" || result.status === 410 || result.status === 404) {
      this.finish("ended");
      return;
    }

    // Let go (gone quiet too long, or no longer allowed): asking to
    // join again gets back in, or the server's final answer.
    if (result.status === 403) {
      void this.rejoin();
      return;
    }

    if (result.ok && result.data) this.set({ viewerCount: result.data.viewerCount });
  }

  private addComment(comment: ApiLiveComment, live = true) {
    if (this.done) return;

    if (comment.kind === "ended") {
      if (live) this.finish("ended");
      return;
    }

    if (this.snapshot.comments.some((existing) => existing.id === comment.id)) return;

    this.set({
      comments: [...this.snapshot.comments, comment].slice(-MAX_COMMENTS),
      hearts: this.snapshot.hearts + (comment.kind === "heart" && live ? 1 : 0),
    });
  }

  async sendComment(text: string): Promise<string | null> {
    if (!this.liveId || this.done) return LIVE_ENDED;

    const result = await liveRequest<{ comment: ApiLiveComment }>(this.fetcher, `/api/lives/${this.liveId}/comments`, "POST", {
      kind: "comment",
      text,
    });

    if (!result.ok || !result.data) return result.message ?? LIVE_LOST;

    this.addComment(result.data.comment);
    return null;
  }

  async sendHeart(): Promise<void> {
    if (!this.liveId || this.done) return;

    const result = await liveRequest<{ comment: ApiLiveComment }>(this.fetcher, `/api/lives/${this.liveId}/comments`, "POST", {
      kind: "heart",
    });

    if (result.ok && result.data) this.addComment(result.data.comment);
  }

  private stop() {
    this.done = true;
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.stallTimer) clearInterval(this.stallTimer);
    this.heartbeatTimer = this.stallTimer = null;
    this.comments?.unsubscribe();
    this.comments = null;
    this.peer?.close();
    this.peer = null;
  }

  private finish(phase: "ended" | "error", error: string | null = null) {
    if (this.done) return;
    this.stop();
    this.set({ phase, error });
  }

  /** The screen closed. */
  leave() {
    this.stop();
    this.listeners.clear();
  }
}
