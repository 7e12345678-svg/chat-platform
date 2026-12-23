// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CallController,
  type CallSnapshot,
  type IncomingSignal,
  type OutgoingSignal,
} from "./call-controller";

const ME = "me";
const DARA = "dara";

/* ------------------------------------------------------------
 * Fakes
 * ------------------------------------------------------------ */

function fakeTrack(kind: "audio" | "video") {
  return { kind, enabled: true, stop: vi.fn() };
}

function fakeStream(video: boolean) {
  const tracks = [fakeTrack("audio"), ...(video ? [fakeTrack("video")] : [])];

  return {
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((track) => track.kind === "audio"),
    getVideoTracks: () => tracks.filter((track) => track.kind === "video"),
  } as unknown as MediaStream;
}

class FakePeer {
  remoteDescription: RTCSessionDescriptionInit | null = null;
  localDescription: RTCSessionDescriptionInit | null = null;
  connectionState: RTCPeerConnectionState = "new";
  candidates: RTCIceCandidateInit[] = [];
  closed = false;
  onicecandidate: ((event: { candidate: unknown }) => void) | null = null;
  ontrack: ((event: unknown) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;

  addTrack = vi.fn();
  createOffer = vi.fn(async () => ({ type: "offer" as const, sdp: "offer-sdp" }));
  createAnswer = vi.fn(async () => ({ type: "answer" as const, sdp: "answer-sdp" }));

  async setLocalDescription(description: RTCSessionDescriptionInit) {
    this.localDescription = description;
  }

  async setRemoteDescription(description: RTCSessionDescriptionInit) {
    this.remoteDescription = description;
  }

  async addIceCandidate(candidate: RTCIceCandidateInit) {
    this.candidates.push(candidate);
  }

  close() {
    this.closed = true;
  }

  emitCandidate(candidate: string) {
    this.onicecandidate?.({ candidate: { toJSON: () => ({ candidate }) } });
  }

  connect() {
    this.connectionState = "connected";
    this.onconnectionstatechange?.();
  }
}

function setup(options: { mediaError?: Error } = {}) {
  const sent: OutgoingSignal[] = [];
  const snapshots: CallSnapshot[] = [];
  const peers: FakePeer[] = [];

  const controller = new CallController({
    userId: ME,
    sendSignal: async (signal) => {
      sent.push(signal);
      return null;
    },
    onChange: (snapshot) => snapshots.push(snapshot),
    iceServers: [],
    getUserMedia: async (constraints) => {
      if (options.mediaError) {
        throw options.mediaError;
      }
      return fakeStream(Boolean(constraints.video));
    },
    createPeerConnection: () => {
      const peer = new FakePeer();
      peers.push(peer);
      return peer as unknown as RTCPeerConnection;
    },
    ringTimeoutMs: 1000,
    endedDisplayMs: 500,
  });

  return {
    controller,
    sent,
    peers,
    state: () => controller.getSnapshot(),
  };
}

const signal = (overrides: Partial<IncomingSignal>): IncomingSignal => ({
  call_id: "call-1",
  conversation_id: "c1",
  from_user_id: DARA,
  kind: "offer",
  payload: { sdp: "remote-offer", video: true },
  ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/* ------------------------------------------------------------
 * Tests
 * ------------------------------------------------------------ */

describe("CallController: calling", () => {
  it("sends an offer, then ICE once the offer is out", async () => {
    const { controller, sent, peers, state } = setup();

    expect(await controller.start("c1", DARA, true)).toBeNull();

    expect(state().phase).toBe("outgoing");
    expect(state().video).toBe(true);
    expect(sent[0]).toMatchObject({
      conversationId: "c1",
      toUserId: DARA,
      kind: "offer",
      payload: { sdp: "offer-sdp", video: true },
    });

    peers[0].emitCandidate("a");
    expect(sent[1]).toMatchObject({ kind: "ice", payload: { candidate: { candidate: "a" } } });
  });

  it("connects when the answer arrives and media flows", async () => {
    const { controller, peers, state } = setup();
    await controller.start("c1", DARA, false);
    const callId = state().callId!;

    // ICE before the answer is buffered.
    await controller.handleSignal(signal({ call_id: callId, kind: "ice", payload: { candidate: { candidate: "x" } } }));
    expect(peers[0].candidates).toEqual([]);

    await controller.handleSignal(signal({ call_id: callId, kind: "answer", payload: { sdp: "answer" } }));
    expect(state().phase).toBe("connecting");
    expect(peers[0].remoteDescription).toEqual({ type: "answer", sdp: "answer" });
    expect(peers[0].candidates).toEqual([{ candidate: "x" }]);

    peers[0].connect();
    expect(state().phase).toBe("active");
    expect(state().connectedAt).not.toBeNull();
  });

  it("gives up after ringing with no answer", async () => {
    const { controller, sent, state } = setup();
    await controller.start("c1", DARA, false);

    vi.advanceTimersByTime(1000);

    expect(state().phase).toBe("ended");
    expect(state().endReason).toBe("No answer");
    expect(sent.at(-1)?.kind).toBe("end");

    vi.advanceTimersByTime(500);
    expect(state().phase).toBe("idle");
  });

  it("shows Declined and stops the microphone", async () => {
    const { controller, state } = setup();
    await controller.start("c1", DARA, false);
    const stream = state().localStream!;

    await controller.handleSignal(signal({ call_id: state().callId!, kind: "decline", payload: null }));

    expect(state().endReason).toBe("Declined");
    expect(stream.getTracks()[0].stop).toHaveBeenCalled();
  });

  it("explains a blocked microphone", async () => {
    const error = Object.assign(new Error("denied"), { name: "NotAllowedError" });
    const { controller, state } = setup({ mediaError: error });

    expect(await controller.start("c1", DARA, false)).toMatch(/microphone/i);
    expect(state().phase).toBe("idle");
  });
});

describe("CallController: receiving", () => {
  it("rings, then answers on accept", async () => {
    const { controller, sent, peers, state } = setup();

    await controller.handleSignal(signal({}));
    // Caller's ICE arrives before I accept.
    await controller.handleSignal(signal({ kind: "ice", payload: { candidate: { candidate: "early" } } }));

    expect(state()).toMatchObject({ phase: "incoming", peerId: DARA, video: true, callId: "call-1" });

    expect(await controller.accept()).toBeNull();

    expect(peers[0].remoteDescription).toEqual({ type: "offer", sdp: "remote-offer" });
    expect(peers[0].candidates).toEqual([{ candidate: "early" }]);
    expect(sent[0]).toMatchObject({ kind: "answer", callId: "call-1", toUserId: DARA, payload: { sdp: "answer-sdp" } });
  });

  it("declines", async () => {
    const { controller, sent, state } = setup();
    await controller.handleSignal(signal({}));

    controller.decline();

    expect(sent[0]).toMatchObject({ kind: "decline", callId: "call-1" });
    expect(state().phase).toBe("idle");
  });

  it("shows Missed call when the caller hangs up first", async () => {
    const { controller, state } = setup();
    await controller.handleSignal(signal({}));

    await controller.handleSignal(signal({ kind: "end", payload: null }));

    expect(state().endReason).toBe("Missed call");
  });

  it("answers busy to a second call", async () => {
    const { controller, sent, state } = setup();
    await controller.start("c1", DARA, false);

    await controller.handleSignal(signal({ call_id: "other-call", from_user_id: "sok", conversation_id: "c2" }));

    expect(state().phase).toBe("outgoing");
    expect(sent.at(-1)).toMatchObject({ kind: "busy", callId: "other-call", toUserId: "sok", conversationId: "c2" });
  });

  it("ignores its own signals", async () => {
    const { controller, state } = setup();
    await controller.handleSignal(signal({ from_user_id: ME }));
    expect(state().phase).toBe("idle");
  });
});

describe("CallController: in call", () => {
  it("mutes and turns the camera off", async () => {
    const { controller, state } = setup();
    await controller.start("c1", DARA, true);
    const stream = state().localStream!;

    controller.toggleMute();
    controller.toggleCamera();

    expect(state().muted).toBe(true);
    expect(state().cameraOff).toBe(true);
    expect(stream.getAudioTracks()[0].enabled).toBe(false);
    expect(stream.getVideoTracks()[0].enabled).toBe(false);
  });

  it("hangs up: tells the peer and closes the connection", async () => {
    const { controller, sent, peers, state } = setup();
    await controller.start("c1", DARA, false);

    controller.hangUp();

    expect(sent.at(-1)?.kind).toBe("end");
    expect(peers[0].closed).toBe(true);
    expect(state().endReason).toBe("Call ended");
  });
});

describe("CallController: signed in on several devices", () => {
  /** What my other device sent, as the server passes it on to me. */
  const elsewhere = (kind: "answer" | "decline") => signal({ from_user_id: ME, kind, payload: null });

  const talking = async () => {
    const call = setup();
    await call.controller.start("c1", DARA, false);
    const callId = call.state().callId!;
    await call.controller.handleSignal(signal({ call_id: callId, kind: "answer", payload: { sdp: "answer" } }));
    call.peers[0].connect();
    return { ...call, callId };
  };

  it("keeps talking when their other device declines late", async () => {
    const { controller, state, callId } = await talking();

    await controller.handleSignal(signal({ call_id: callId, kind: "decline", payload: null }));

    expect(state().phase).toBe("active");
  });

  it.each(["answer", "decline"] as const)("stops ringing after my other device sent: %s", async (kind) => {
    const { controller, sent, state } = setup();
    await controller.handleSignal(signal({}));

    await controller.handleSignal(elsewhere(kind));

    expect(state().phase).toBe("idle");
    expect(sent).toEqual([]);
  });

  it("isn't stopped by its own answer coming back", async () => {
    const { controller, state } = setup();
    await controller.handleSignal(signal({}));
    await controller.accept();

    await controller.handleSignal(elsewhere("answer"));

    expect(state().phase).toBe("connecting");
  });

  it("lets my phone ring on when I close a tab that rings too", async () => {
    const { controller, sent } = setup();
    await controller.handleSignal(signal({}));
    const beacon = vi.fn();

    controller.endForUnload(beacon);
    controller.dispose();

    expect(beacon).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it("still ends a call when its own tab closes", async () => {
    const { controller, callId } = await talking();
    const beacon = vi.fn();

    controller.endForUnload(beacon);

    expect(beacon).toHaveBeenCalledWith(expect.objectContaining({ kind: "end", callId }));
  });
});

describe("CallController: relay servers (TURN)", () => {
  const RELAY = [{ urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "u", credential: "c" }];

  function withLoader(loadIceServers: () => Promise<RTCIceServer[]>) {
    const configs: RTCConfiguration[] = [];
    const controller = new CallController({
      userId: ME,
      sendSignal: async () => null,
      onChange: () => undefined,
      loadIceServers,
      getUserMedia: async (constraints) => fakeStream(Boolean(constraints.video)),
      createPeerConnection: (config) => {
        configs.push(config);
        return new FakePeer() as unknown as RTCPeerConnection;
      },
      ringTimeoutMs: 1000,
    });
    return { controller, configs };
  }

  it("calls through the servers the app hands out", async () => {
    const { controller, configs } = withLoader(async () => RELAY);

    expect(await controller.start("c1", DARA, false)).toBeNull();

    expect(configs[0].iceServers).toEqual(RELAY);
  });

  it("answers through them too", async () => {
    const { controller, configs } = withLoader(async () => RELAY);

    await controller.handleSignal(signal({ payload: { sdp: "remote-offer", video: false } }));
    await controller.accept();

    expect(configs[0].iceServers).toEqual(RELAY);
  });

  it("still calls with STUN when loading them fails", async () => {
    const { controller, configs } = withLoader(() => Promise.reject(new Error("offline")));

    expect(await controller.start("c1", DARA, false)).toBeNull();

    expect(JSON.stringify(configs[0].iceServers)).toContain("stun:");
  });
});
