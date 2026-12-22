// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CallController,
  getIceServers,
  type CallSnapshot,
  type IncomingSignal,
  type OutgoingSignal,
} from "./call-controller";

/* ============================================================
 * Dropped connections: wait, ICE restart, clear errors.
 * ============================================================ */

const ME = "me";
const DARA = "dara";

function fakeStream() {
  const tracks = [{ kind: "audio", enabled: true, stop: vi.fn() }];

  return {
    getTracks: () => tracks,
    getAudioTracks: () => tracks,
    getVideoTracks: () => [],
  } as unknown as MediaStream;
}

const sdpWithUfrag = (kind: string, ufrag: string) =>
  `v=0\r\na=ice-ufrag:${ufrag}\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n${kind}`;

class FakePeer {
  remoteDescription: RTCSessionDescriptionInit | null = null;
  localDescription: RTCSessionDescriptionInit | null = null;
  signalingState: RTCSignalingState = "stable";
  connectionState: RTCPeerConnectionState = "new";
  candidates: RTCIceCandidateInit[] = [];
  closed = false;
  offers: (RTCOfferOptions | undefined)[] = [];
  onicecandidate: ((event: { candidate: unknown }) => void) | null = null;
  ontrack: ((event: unknown) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  /** Resolves setRemoteDescription when set (to test races). */
  holdRemote: Promise<void> | null = null;
  private offerCount = 0;

  addTrack = vi.fn();

  async createOffer(options?: RTCOfferOptions) {
    this.offers.push(options);
    this.offerCount += 1;
    return { type: "offer" as const, sdp: sdpWithUfrag("offer", `local${this.offerCount}`) };
  }

  async createAnswer() {
    return { type: "answer" as const, sdp: sdpWithUfrag("answer", "callee-answer") };
  }

  async setLocalDescription(description: RTCSessionDescriptionInit) {
    if (description.type === "rollback") {
      this.signalingState = "stable";
      return;
    }

    this.localDescription = description;
    this.signalingState = description.type === "offer" ? "have-local-offer" : "stable";
  }

  async setRemoteDescription(description: RTCSessionDescriptionInit) {
    if (this.holdRemote) {
      await this.holdRemote;
    }

    this.remoteDescription = description;
    this.signalingState = description.type === "offer" ? "have-remote-offer" : "stable";
  }

  async addIceCandidate(candidate: RTCIceCandidateInit) {
    this.candidates.push(candidate);
  }

  close() {
    this.closed = true;
  }

  setState(state: RTCPeerConnectionState) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }

  emitCandidate(candidate: string) {
    this.onicecandidate?.({ candidate: { toJSON: () => ({ candidate }) } });
  }
}

function setup(hooks: { beforeSend?: (signal: OutgoingSignal) => Promise<void> } = {}) {
  const sent: OutgoingSignal[] = [];
  const peers: FakePeer[] = [];
  const snapshots: CallSnapshot[] = [];

  const controller = new CallController({
    userId: ME,
    sendSignal: async (signal) => {
      await hooks.beforeSend?.(signal);
      sent.push(signal);
      return null;
    },
    onChange: (snapshot) => snapshots.push(snapshot),
    iceServers: [],
    getUserMedia: async () => fakeStream(),
    createPeerConnection: () => {
      const peer = new FakePeer();
      peers.push(peer);
      return peer as unknown as RTCPeerConnection;
    },
    ringTimeoutMs: 45_000,
    endedDisplayMs: 500,
    disconnectGraceMs: 2_000,
    reconnectTimeoutMs: 20_000,
    connectTimeoutMs: 15_000,
    restartRetryMs: 6_000,
  });

  return { controller, sent, peers, snapshots, state: () => controller.getSnapshot() };
}

const signal = (overrides: Partial<IncomingSignal>): IncomingSignal => ({
  call_id: "call-1",
  conversation_id: "c1",
  from_user_id: DARA,
  kind: "offer",
  payload: { sdp: sdpWithUfrag("offer", "caller1"), video: false },
  ...overrides,
});

/** Let pending promise callbacks run (fake timers don't). */
const flush = async () => {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
};

/** Caller with a connected call. */
async function connectedCaller(hooks: Parameters<typeof setup>[0] = {}) {
  const ctx = setup(hooks);
  await ctx.controller.start("c1", DARA, false);
  const callId = ctx.state().callId!;

  await ctx.controller.handleSignal(
    signal({ call_id: callId, kind: "answer", payload: { sdp: sdpWithUfrag("answer", "callee1") } }),
  );
  ctx.peers[0].setState("connected");

  return { ...ctx, callId };
}

/** Callee with a connected call. */
async function connectedCallee() {
  const ctx = setup();
  await ctx.controller.handleSignal(signal({}));
  await ctx.controller.accept();
  ctx.peers[0].setState("connected");

  return ctx;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("CallController: a dropped connection", () => {
  it("does not hang up on 'disconnected': it shows Reconnecting and waits", async () => {
    const { peers, sent, state } = await connectedCaller();
    const sentBefore = sent.length;

    peers[0].setState("disconnected");

    expect(state().phase).toBe("active");
    expect(state().reconnecting).toBe(true);
    expect(peers[0].closed).toBe(false);
    expect(sent.slice(sentBefore).map((item) => item.kind)).not.toContain("end");
  });

  it("recovers by itself when the connection comes back within the grace time", async () => {
    const { peers, sent, state } = await connectedCaller();
    const connectedAt = state().connectedAt;
    const sentBefore = sent.length;

    peers[0].setState("disconnected");
    vi.advanceTimersByTime(1_000);
    peers[0].setState("connected");
    vi.advanceTimersByTime(30_000);
    await flush();

    expect(state()).toMatchObject({ phase: "active", reconnecting: false, connectedAt });
    expect(peers[0].offers).toHaveLength(1);
    expect(sent.slice(sentBefore)).toEqual([]);
  });

  it("caller: still disconnected after the grace time → ICE restart offer", async () => {
    const { peers, sent, callId } = await connectedCaller();

    peers[0].setState("disconnected");
    await vi.advanceTimersByTimeAsync(2_000);

    expect(peers[0].offers.at(-1)).toEqual({ iceRestart: true });
    expect(sent.at(-1)).toMatchObject({
      kind: "offer",
      callId,
      toUserId: DARA,
      payload: { restart: true, video: false },
    });
  });

  it("caller: 'failed' restarts ICE right away instead of ending", async () => {
    const { peers, sent, state } = await connectedCaller();

    peers[0].setState("failed");
    await flush();

    expect(state().phase).toBe("active");
    expect(peers[0].offers.at(-1)).toEqual({ iceRestart: true });
    expect(sent.at(-1)?.kind).toBe("offer");
  });

  it("caller: applies the restart answer and is connected again", async () => {
    const { controller, peers, callId, state } = await connectedCaller();

    peers[0].setState("failed");
    await flush();

    await controller.handleSignal(
      signal({ call_id: callId, kind: "answer", payload: { sdp: sdpWithUfrag("answer", "callee2") } }),
    );

    expect(peers[0].remoteDescription?.sdp).toContain("callee2");

    peers[0].setState("connected");
    expect(state()).toMatchObject({ phase: "active", reconnecting: false });
  });

  it("caller: holds back new ICE candidates until the restart offer is sent", async () => {
    let slowOffers = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    // Slow signalling: the restart offer's POST takes a while.
    const { peers, sent } = await connectedCaller({
      beforeSend: async (item) => {
        if (slowOffers && item.kind === "offer") {
          await gate;
        }
      },
    });
    slowOffers = true;
    const sentBefore = sent.length;

    peers[0].setState("failed");
    await flush();
    peers[0].emitCandidate("new-session");
    await flush();

    expect(sent.slice(sentBefore)).toEqual([]);

    release();
    await flush();

    expect(sent.slice(sentBefore).map((item) => item.kind)).toEqual(["offer", "ice"]);
    expect(sent.at(-1)?.payload).toEqual({ candidate: { candidate: "new-session" } });
  });

  it("caller: heals before the restart answer, then drops again → restarts again", async () => {
    const { controller, peers, sent, callId } = await connectedCaller();

    peers[0].setState("failed");
    await flush();
    peers[0].setState("connected");

    peers[0].setState("failed");
    await flush();

    expect(peers[0].offers.filter((item) => item?.iceRestart)).toHaveLength(2);
    expect(sent.filter((item) => item.kind === "offer")).toHaveLength(3);

    // A late answer to the newest offer still applies.
    await controller.handleSignal(
      signal({ call_id: callId, kind: "answer", payload: { sdp: sdpWithUfrag("answer", "callee3") } }),
    );
    expect(peers[0].remoteDescription?.sdp).toContain("callee3");
  });

  it("callee: answers a restart offer for the current call", async () => {
    const { controller, peers, sent, state } = await connectedCallee();
    peers[0].setState("disconnected");

    await controller.handleSignal(
      signal({ payload: { sdp: sdpWithUfrag("offer", "caller2"), video: false, restart: true } }),
    );

    expect(peers[0].remoteDescription?.sdp).toContain("caller2");
    expect(sent.at(-1)).toMatchObject({ kind: "answer", callId: "call-1", toUserId: DARA });
    expect(state().phase).toBe("active");
  });

  it("buffers ICE for the new session while the restart offer is being applied", async () => {
    const { controller, peers } = await connectedCallee();
    let release!: () => void;
    peers[0].holdRemote = new Promise<void>((resolve) => {
      release = resolve;
    });

    const applying = controller.handleSignal(
      signal({ payload: { sdp: sdpWithUfrag("offer", "caller2"), video: false, restart: true } }),
    );
    await flush();

    await controller.handleSignal(
      signal({ kind: "ice", payload: { candidate: { candidate: "c2", usernameFragment: "caller2" } } }),
    );
    expect(peers[0].candidates).not.toContainEqual({ candidate: "c2", usernameFragment: "caller2" });

    release();
    await applying;

    expect(peers[0].candidates).toContainEqual({ candidate: "c2", usernameFragment: "caller2" });
  });

  it("ends with a clear message when the connection does not come back", async () => {
    const { peers, sent, state } = await connectedCaller();

    peers[0].setState("disconnected");
    await vi.advanceTimersByTimeAsync(20_000);

    expect(state().phase).toBe("ended");
    expect(state().endReason).toMatch(/connection lost/i);
    expect(sent.at(-1)?.kind).toBe("end");
    expect(peers[0].closed).toBe(true);
  });

  it("callee also gives up (and tells the caller) if no restart arrives", async () => {
    const { peers, sent, state } = await connectedCallee();

    peers[0].setState("failed");
    await vi.advanceTimersByTimeAsync(20_000);

    expect(state().endReason).toMatch(/connection lost/i);
    expect(sent.at(-1)?.kind).toBe("end");
  });
});

describe("CallController: never connects", () => {
  it("explains that the network blocked the call", async () => {
    const { controller, peers, state, callId } = await (async () => {
      const ctx = setup();
      await ctx.controller.start("c1", DARA, false);
      return { ...ctx, callId: ctx.state().callId! };
    })();

    await controller.handleSignal(
      signal({ call_id: callId, kind: "answer", payload: { sdp: sdpWithUfrag("answer", "callee1") } }),
    );
    expect(state().phase).toBe("connecting");

    // ICE checks never succeed: connect timeout, one restart, then give up.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(peers[0].offers.at(-1)).toEqual({ iceRestart: true });

    await vi.advanceTimersByTimeAsync(20_000);

    expect(state().phase).toBe("ended");
    expect(state().endReason).toMatch(/couldn't connect/i);
  });
});

describe("CallController: microphone and HTTPS errors", () => {
  it("explains that calls need HTTPS on an insecure page", async () => {
    vi.stubGlobal("window", { isSecureContext: false });
    vi.stubGlobal("navigator", {});

    const controller = new CallController({
      userId: ME,
      sendSignal: async () => null,
      onChange: () => undefined,
      iceServers: [],
    });

    expect(await controller.start("c1", DARA, false)).toMatch(/https/i);
    expect(controller.getSnapshot().phase).toBe("idle");
  });

  it("says the microphone is blocked and how to allow it", async () => {
    const controller = new CallController({
      userId: ME,
      sendSignal: async () => null,
      onChange: () => undefined,
      iceServers: [],
      getUserMedia: async () => {
        throw Object.assign(new Error("denied"), { name: "NotAllowedError" });
      },
    });

    expect(await controller.start("c1", DARA, false)).toMatch(/microphone.*blocked/i);
  });
});

describe("getIceServers", () => {
  it("uses STUN only without TURN settings", () => {
    vi.stubEnv("NEXT_PUBLIC_TURN_URL", "");

    const servers = getIceServers();

    expect(servers).toHaveLength(1);
    expect(String(servers[0].urls)).toContain("stun:");
  });

  it("accepts several comma-separated TURN URLs", () => {
    vi.stubEnv("NEXT_PUBLIC_TURN_URL", "turn:turn.example.com:3478?transport=udp, turns:turn.example.com:443?transport=tcp");
    vi.stubEnv("NEXT_PUBLIC_TURN_USERNAME", "user");
    vi.stubEnv("NEXT_PUBLIC_TURN_CREDENTIAL", "secret");

    expect(getIceServers()[1]).toEqual({
      urls: ["turn:turn.example.com:3478?transport=udp", "turns:turn.example.com:443?transport=tcp"],
      username: "user",
      credential: "secret",
    });
  });
});
