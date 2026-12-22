// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CallController, type CallSummary, type IncomingSignal, type OutgoingSignal } from "./call-controller";
import { GroupCallController, type GroupCallApi } from "./group-call-controller";

/* ------------------------------------------------------------
 * Fakes with transceivers (for screen sharing)
 * ------------------------------------------------------------ */

function fakeTrack(kind: "audio" | "video") {
  return { kind, enabled: true, stop: vi.fn(), onended: null as null | (() => void) };
}

function fakeStream(kinds: ("audio" | "video")[]) {
  const tracks = kinds.map(fakeTrack);
  return {
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((track) => track.kind === "audio"),
    getVideoTracks: () => tracks.filter((track) => track.kind === "video"),
  } as unknown as MediaStream;
}

class FakeSender {
  track: unknown = null;
  replaceTrack = vi.fn(async (track: unknown) => {
    this.track = track;
  });
}

class FakePeer {
  remoteDescription: RTCSessionDescriptionInit | null = null;
  connectionState = "new";
  closed = false;
  transceivers: { sender: FakeSender; receiver: { track: { kind: string } }; direction: string }[] = [];
  onicecandidate: unknown = null;
  ontrack: unknown = null;
  onconnectionstatechange: (() => void) | null = null;

  addTrack(track: { kind: string }) {
    const sender = new FakeSender();
    sender.track = track;
    this.transceivers.push({ sender, receiver: { track: { kind: track.kind } }, direction: "sendrecv" });
  }

  addTransceiver(kind: string, init: { direction: string }) {
    this.transceivers.push({ sender: new FakeSender(), receiver: { track: { kind } }, direction: init.direction });
  }

  getTransceivers() {
    return this.transceivers;
  }

  createOffer = vi.fn(async () => ({ type: "offer" as const, sdp: "offer-sdp" }));
  createAnswer = vi.fn(async () => ({ type: "answer" as const, sdp: "answer-sdp" }));
  async setLocalDescription() {}
  async setRemoteDescription(description: RTCSessionDescriptionInit) {
    this.remoteDescription = description;
    // The offer brings a video m-line we can answer on.
    if (!this.transceivers.some((item) => item.receiver.track.kind === "video")) {
      this.transceivers.push({ sender: new FakeSender(), receiver: { track: { kind: "video" } }, direction: "recvonly" });
    }
  }
  async addIceCandidate() {}
  close() {
    this.closed = true;
  }
  connect() {
    this.connectionState = "connected";
    this.onconnectionstatechange?.();
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/* ------------------------------------------------------------
 * 1:1 calls: screen share, state, history
 * ------------------------------------------------------------ */

function setupOneToOne() {
  const sent: OutgoingSignal[] = [];
  const peers: FakePeer[] = [];
  const ended: CallSummary[] = [];
  const screen = fakeStream(["video"]);

  const controller = new CallController({
    userId: "me",
    sendSignal: async (signal) => {
      sent.push(signal);
      return null;
    },
    onChange: () => undefined,
    iceServers: [],
    getUserMedia: async (constraints) => fakeStream(constraints.video ? ["audio", "video"] : ["audio"]),
    getDisplayMedia: async () => screen,
    createPeerConnection: () => {
      const peer = new FakePeer();
      peers.push(peer);
      return peer as unknown as RTCPeerConnection;
    },
    onCallEnded: (summary) => ended.push(summary),
    ringTimeoutMs: 1000,
    endedDisplayMs: 100,
  });

  return { controller, sent, peers, ended, screen };
}

describe("1:1 screen sharing", () => {
  it("adds a video slot to voice calls and shares the screen on it", async () => {
    const { controller, sent, peers, screen } = setupOneToOne();
    await controller.start("c1", "dara", false);
    const callId = controller.getSnapshot().callId!;

    // audio sender + empty video slot
    expect(peers[0].transceivers.map((item) => item.receiver.track.kind)).toEqual(["audio", "video"]);

    await controller.handleSignal({ call_id: callId, conversation_id: "c1", from_user_id: "dara", kind: "answer", payload: { sdp: "a" } });
    peers[0].connect();

    expect(await controller.toggleScreenShare()).toBeNull();
    expect(controller.getSnapshot().screenSharing).toBe(true);
    expect(peers[0].transceivers[1].sender.replaceTrack).toHaveBeenCalledWith(screen.getVideoTracks()[0]);
    expect(sent.at(-1)).toMatchObject({ kind: "state", payload: { screen: true, muted: false } });

    await controller.toggleScreenShare();
    expect(controller.getSnapshot().screenSharing).toBe(false);
    expect(peers[0].transceivers[1].sender.track).toBeNull();
  });

  it("shows what the other side reports", async () => {
    const { controller } = setupOneToOne();
    await controller.start("c1", "dara", true);
    const callId = controller.getSnapshot().callId!;

    await controller.handleSignal({ call_id: callId, conversation_id: "c1", from_user_id: "dara", kind: "state", payload: { muted: true, screen: true } });
    expect(controller.getSnapshot()).toMatchObject({ remoteMuted: true, remoteScreenSharing: true, remoteCameraOff: false });
  });

  it("reports a finished call for the history", async () => {
    const { controller, peers, ended } = setupOneToOne();
    await controller.start("c1", "dara", false);
    const callId = controller.getSnapshot().callId!;
    await controller.handleSignal({ call_id: callId, conversation_id: "c1", from_user_id: "dara", kind: "answer", payload: { sdp: "a" } });
    peers[0].connect();

    controller.hangUp();
    expect(ended).toEqual([
      expect.objectContaining({ callId, outgoing: true, video: false, connectedAt: expect.any(Number), reason: "Call ended" }),
    ]);
  });

  it("replies busy while in a group call", async () => {
    const sent: OutgoingSignal[] = [];
    const controller = new CallController({
      userId: "me",
      sendSignal: async (signal) => {
        sent.push(signal);
        return null;
      },
      onChange: () => undefined,
      isBusyElsewhere: () => true,
    });

    await controller.handleSignal({ call_id: "x", conversation_id: "c1", from_user_id: "dara", kind: "offer", payload: { sdp: "o" } });
    expect(sent).toEqual([expect.objectContaining({ kind: "busy", toUserId: "dara" })]);
    expect(await controller.start("c1", "dara", false)).toBe("You are already in a call.");
  });
});

/* ------------------------------------------------------------
 * Group calls
 * ------------------------------------------------------------ */

function setupGroup(userId: string, otherIds: string[]) {
  const sent: OutgoingSignal[] = [];
  const peers: FakePeer[] = [];
  const api: GroupCallApi = {
    join: vi.fn(async () => ({ ok: true as const, otherIds })),
    heartbeat: vi.fn(async () => true),
    leave: vi.fn(async () => undefined),
  };

  const controller = new GroupCallController({
    userId,
    sendSignal: async (signal) => {
      sent.push(signal);
      return null;
    },
    api,
    onChange: () => undefined,
    iceServers: [],
    getUserMedia: async () => fakeStream(["audio"]),
    getDisplayMedia: async () => fakeStream(["video"]),
    createPeerConnection: () => {
      const peer = new FakePeer();
      peers.push(peer);
      return peer as unknown as RTCPeerConnection;
    },
    heartbeatMs: 1000,
  });

  return { controller, sent, peers, api };
}

const groupSignal = (overrides: Partial<IncomingSignal>): IncomingSignal => ({
  call_id: "call-1",
  conversation_id: "g1",
  from_user_id: "bob",
  kind: "offer",
  payload: { sdp: "remote", group: true },
  ...overrides,
});

describe("GroupCallController", () => {
  it("offers to everyone already in the call", async () => {
    const { controller, sent } = setupGroup("me", ["ana", "bob"]);

    expect(await controller.join("call-1", "g1", false)).toBeNull();
    await vi.waitFor(() => expect(sent.filter((item) => item.kind === "offer")).toHaveLength(2));

    expect(sent.filter((item) => item.kind === "offer").map((item) => item.toUserId).sort()).toEqual(["ana", "bob"]);
    expect(sent.every((item) => (item.payload as { group?: boolean }).group === true)).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ phase: "active", callId: "call-1" });
  });

  it("answers people who join after me", async () => {
    const { controller, sent } = setupGroup("me", []);
    await controller.join("call-1", "g1", false);

    await controller.handleSignal(groupSignal({}));
    expect(sent.at(-1)).toMatchObject({ kind: "answer", toUserId: "bob", payload: { sdp: "answer-sdp", group: true } });
    expect(controller.getSnapshot().peers.map((peer) => peer.userId)).toEqual(["bob"]);
  });

  it("resolves offers in both directions by user id", async () => {
    // "me" < "zed": I keep my offer and ignore theirs.
    const low = setupGroup("me", ["zed"]);
    await low.controller.join("call-1", "g1", false);
    await vi.waitFor(() => expect(low.sent.some((item) => item.kind === "offer")).toBe(true));
    await low.controller.handleSignal(groupSignal({ from_user_id: "zed" }));
    expect(low.sent.some((item) => item.kind === "answer")).toBe(false);

    // "me" > "abe": I drop my offer and answer theirs.
    const high = setupGroup("me", ["abe"]);
    await high.controller.join("call-1", "g1", false);
    await vi.waitFor(() => expect(high.sent.some((item) => item.kind === "offer")).toBe(true));
    await high.controller.handleSignal(groupSignal({ from_user_id: "abe" }));
    expect(high.sent.at(-1)).toMatchObject({ kind: "answer", toUserId: "abe" });
    expect(high.peers[0].closed).toBe(true);
  });

  it("ignores signals of other calls and drops people who leave", async () => {
    const { controller, sent } = setupGroup("me", []);
    await controller.join("call-1", "g1", false);

    await controller.handleSignal(groupSignal({ call_id: "other-call" }));
    expect(sent).toHaveLength(0);

    await controller.handleSignal(groupSignal({}));
    expect(controller.getSnapshot().peers).toHaveLength(1);

    await controller.handleSignal(groupSignal({ kind: "leave", payload: { group: true } }));
    expect(controller.getSnapshot().peers).toHaveLength(0);
  });

  it("shares the screen with every peer and tells them", async () => {
    const { controller, sent, peers } = setupGroup("me", []);
    await controller.join("call-1", "g1", false);
    await controller.handleSignal(groupSignal({ from_user_id: "bob" }));
    await controller.handleSignal(groupSignal({ from_user_id: "cat" }));

    expect(await controller.toggleScreenShare()).toBeNull();

    for (const peer of peers) {
      const video = peer.transceivers.find((item) => item.receiver.track.kind === "video")!;
      expect(video.sender.replaceTrack).toHaveBeenCalled();
      expect(video.direction).toBe("sendrecv");
    }

    expect(sent.filter((item) => item.kind === "state").map((item) => item.toUserId).sort()).toEqual(["bob", "cat"]);
  });

  it("leaves: tells peers and the server", async () => {
    const { controller, sent, api } = setupGroup("me", []);
    await controller.join("call-1", "g1", false);
    await controller.handleSignal(groupSignal({}));

    controller.leave();
    expect(sent.at(-1)).toMatchObject({ kind: "leave", toUserId: "bob" });
    expect(api.leave).toHaveBeenCalledWith("call-1");
    expect(controller.getSnapshot().phase).toBe("ended");
  });

  it("stops when the server says the call is over", async () => {
    const { controller, api } = setupGroup("me", []);
    vi.mocked(api.heartbeat).mockResolvedValue(false);
    await controller.join("call-1", "g1", false);

    await vi.advanceTimersByTimeAsync(1000);
    expect(controller.getSnapshot().phase).toBe("ended");
  });

  it("won't join while in a 1:1 call", async () => {
    const controller = new GroupCallController({
      userId: "me",
      sendSignal: async () => null,
      api: { join: vi.fn(), heartbeat: vi.fn(), leave: vi.fn() } as unknown as GroupCallApi,
      onChange: () => undefined,
      isBusyElsewhere: () => true,
    });

    expect(await controller.join("call-1", "g1", false)).toBe("You are already in a call.");
  });
});

/* ------------------------------------------------------------
 * Group calls: a dropped connection is not the end
 * ------------------------------------------------------------ */

function dropTo(peer: FakePeer, state: "disconnected" | "failed" | "connected") {
  peer.connectionState = state;
  peer.onconnectionstatechange?.();
}

describe("GroupCallController: dropped connections", () => {
  it("keeps the person and offers again (I called them) when the connection fails", async () => {
    const { controller, sent, peers } = setupGroup("me", ["ana"]);
    await controller.join("call-1", "g1", false);
    await vi.waitFor(() => expect(sent.filter((item) => item.kind === "offer")).toHaveLength(1));
    peers[0].connect();

    dropTo(peers[0], "failed");

    expect(controller.getSnapshot().peers).toMatchObject([{ userId: "ana", connected: false }]);
    await vi.waitFor(() => expect(sent.filter((item) => item.kind === "offer")).toHaveLength(2));
    expect(sent.at(-1)).toMatchObject({ kind: "offer", toUserId: "ana" });
    expect(peers).toHaveLength(2);

    peers[1].connect();
    expect(controller.getSnapshot().peers).toMatchObject([{ userId: "ana", connected: true }]);
  });

  it("waits a moment on 'disconnected' before offering again", async () => {
    const { controller, sent, peers } = setupGroup("me", ["ana"]);
    await controller.join("call-1", "g1", false);
    await vi.waitFor(() => expect(sent.filter((item) => item.kind === "offer")).toHaveLength(1));
    peers[0].connect();

    dropTo(peers[0], "disconnected");
    await vi.advanceTimersByTimeAsync(1_000);
    dropTo(peers[0], "connected");
    await vi.advanceTimersByTimeAsync(60_000);

    expect(sent.filter((item) => item.kind === "offer")).toHaveLength(1);
    expect(controller.getSnapshot().peers).toMatchObject([{ userId: "ana", connected: true }]);
  });

  it("answering side: waits for a new offer, then drops the person if none comes", async () => {
    const { controller, peers } = setupGroup("me", []);
    await controller.join("call-1", "g1", false);
    await controller.handleSignal(groupSignal({}));
    peers[0].connect();

    dropTo(peers[0], "failed");
    expect(controller.getSnapshot().peers).toHaveLength(1);

    // Bob's fresh offer reconnects us before the deadline.
    await controller.handleSignal(groupSignal({ payload: { sdp: "remote-2", group: true } }));
    peers[1].connect();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(controller.getSnapshot().peers).toMatchObject([{ userId: "bob", connected: true }]);

    // This time nothing comes back.
    dropTo(peers[1], "failed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(controller.getSnapshot().peers).toHaveLength(0);
  });
});

describe("GroupCallController: relay servers (TURN)", () => {
  it("connects to each person through the servers the app hands out", async () => {
    const RELAY = [{ urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "u", credential: "c" }];
    const configs: RTCConfiguration[] = [];
    const sent: OutgoingSignal[] = [];
    const controller = new GroupCallController({
      userId: "me",
      sendSignal: async (signal) => {
        sent.push(signal);
        return null;
      },
      api: {
        join: vi.fn(async () => ({ ok: true as const, otherIds: ["ana"] })),
        heartbeat: vi.fn(async () => true),
        leave: vi.fn(async () => undefined),
      },
      onChange: () => undefined,
      loadIceServers: async () => RELAY,
      getUserMedia: async () => fakeStream(["audio"]),
      createPeerConnection: (config) => {
        configs.push(config);
        return new FakePeer() as unknown as RTCPeerConnection;
      },
      heartbeatMs: 1000,
    });

    expect(await controller.join("call-1", "g1", false)).toBeNull();
    await vi.waitFor(() => expect(sent.some((item) => item.kind === "offer")).toBe(true));

    expect(configs[0].iceServers).toEqual(RELAY);
    controller.leave();
  });
});
