import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiLiveComment } from "@/lib/live/shared";
import { LiveViewerController, type LiveViewerSnapshot } from "@/lib/live/viewer-controller";

/* ---------------- fakes ---------------- */

class FakeMediaStream {
  private tracks: unknown[] = [];
  addTrack(track: unknown) {
    this.tracks.push(track);
  }
  getTracks() {
    return [...this.tracks];
  }
}

class FakePeer {
  static all: FakePeer[] = [];
  connectionState = "new";
  remoteDescription: RTCSessionDescriptionInit | null = null;
  localDescription: RTCSessionDescriptionInit | null = null;
  /** Video bytes received; rises by itself unless `stalled`. */
  bytes = 0;
  stalled = false;
  close = vi.fn();
  private listeners = new Map<string, ((event: unknown) => void)[]>();

  constructor(public config: RTCConfiguration) {
    FakePeer.all.push(this);
  }
  async setRemoteDescription(description: RTCSessionDescriptionInit) {
    this.remoteDescription = description;
  }
  async createAnswer() {
    return { type: "answer" as const, sdp: `answer-sdp-${FakePeer.all.indexOf(this) + 1}` };
  }
  async setLocalDescription(description: RTCSessionDescriptionInit) {
    this.localDescription = description;
  }
  async getStats() {
    if (!this.stalled) this.bytes += 1000;
    return new Map([["v", { type: "inbound-rtp", kind: "video", bytesReceived: this.bytes }]]);
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  removeEventListener() {}
  emit(type: string, event: unknown = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  set(state: string) {
    this.connectionState = state;
    this.emit("connectionstatechange");
  }
}

const LIVE = {
  id: "live-1",
  host: { id: "host", username: "dara", displayName: "Dara", avatarUrl: null },
  title: "Hi",
  status: "live",
  startedAt: "2026-12-22T10:00:00.000Z",
  endedAt: null,
  viewerCount: 3,
};

const comment = (id: string, kind: ApiLiveComment["kind"] = "comment", text: string | null = `text ${id}`): ApiLiveComment => ({
  id,
  liveId: "live-1",
  userId: "u",
  authorName: kind === "ended" ? null : "Sok",
  kind,
  text,
  createdAt: "2026-12-22T10:00:00.000Z",
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let answers: Record<string, () => Response | Promise<Response>>;
const fetcher = vi.fn<typeof fetch>(async (input, init) => {
  const key = `${init?.method ?? "GET"} ${String(input)}`;
  const answer = answers[key];
  if (!answer) throw new Error(`unexpected ${key}`);
  return answer();
});
const sent = (key: string) =>
  fetcher.mock.calls
    .filter(([input, init]) => `${init?.method ?? "GET"} ${String(input)}` === key)
    .map(([, init]) => (init?.body ? JSON.parse(String(init.body)) : undefined));

let pushComment: (comment: ApiLiveComment) => void;
const unsubscribe = vi.fn();
const subscribeComments = vi.fn((_liveId: string, onComment: (comment: ApiLiveComment) => void) => {
  pushComment = onComment;
  return { unsubscribe };
});

let snapshots: LiveViewerSnapshot[];
const last = () => snapshots.at(-1)!;
const peer = () => FakePeer.all.at(-1)!;

function makeController() {
  const controller = new LiveViewerController({
    fetcher,
    createPeer: (config) => new FakePeer(config) as unknown as RTCPeerConnection,
    subscribeComments,
    loadIce: async () => [{ urls: "stun:stun.example" }],
  });
  controller.subscribe((snapshot) => snapshots.push(snapshot));
  return controller;
}

async function join() {
  const controller = makeController();
  await expect(controller.join("live-1")).resolves.toBeNull();
  return controller;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.stubGlobal("MediaStream", FakeMediaStream);
  FakePeer.all = [];
  snapshots = [];
  fetcher.mockClear();
  unsubscribe.mockClear();
  subscribeComments.mockClear();
  answers = {
    "POST /api/lives/live-1/watch": () =>
      json(200, { success: true, data: { sessionId: "s-v", offer: "offer-sdp", live: LIVE, recentComments: [comment("c1")] } }),
    "PUT /api/lives/live-1/watch": () => json(200, { success: true }),
    "POST /api/lives/live-1/watch/heartbeat": () => json(200, { success: true, data: { status: "live", viewerCount: 7 } }),
    "POST /api/lives/live-1/comments": () => json(201, { success: true, data: { comment: comment("mine") } }),
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("LiveViewerController", () => {
  it("joins and answers back", async () => {
    await join();

    expect(subscribeComments).toHaveBeenCalledWith("live-1", expect.any(Function));
    expect(peer().config.iceServers).toEqual([{ urls: "stun:stun.example" }]);
    expect(peer().remoteDescription).toEqual({ type: "offer", sdp: "offer-sdp" });
    expect(sent("PUT /api/lives/live-1/watch")).toEqual([{ sessionId: "s-v", answer: "answer-sdp-1" }]);
    expect(last()).toMatchObject({ phase: "watching", live: { id: "live-1" }, viewerCount: 3 });

    const audio = { kind: "audio" };
    const video = { kind: "video" };
    peer().emit("track", { track: audio });
    peer().emit("track", { track: video });
    expect(last().stream?.getTracks()).toEqual([audio, video]);
  });

  it("shows recent comments, then new ones from Realtime", async () => {
    await join();
    expect(last().comments.map((c) => c.id)).toEqual(["c1"]);

    pushComment(comment("c2"));
    pushComment(comment("c2"));

    expect(last().comments.map((c) => c.id)).toEqual(["c1", "c2"]);
  });

  it("keeps the last 100 comments", async () => {
    await join();

    for (let i = 0; i < 120; i += 1) pushComment(comment(`n${i}`));

    expect(last().comments).toHaveLength(100);
    expect(last().comments.at(-1)?.id).toBe("n119");
  });

  it("sends a comment and a heart; hearts float up", async () => {
    const controller = await join();

    await expect(controller.sendComment("hi")).resolves.toBeNull();
    expect(sent("POST /api/lives/live-1/comments")).toEqual([{ kind: "comment", text: "hi" }]);
    expect(last().comments.map((c) => c.id)).toContain("mine");

    answers["POST /api/lives/live-1/comments"] = () => json(201, { success: true, data: { comment: comment("h1", "heart", null) } });
    await controller.sendHeart();
    expect(sent("POST /api/lives/live-1/comments").at(-1)).toEqual({ kind: "heart" });
    expect(last().hearts).toBe(1);

    // The same heart again through Realtime counts once; someone else's counts.
    pushComment(comment("h1", "heart", null));
    pushComment(comment("h2", "heart", null));
    expect(last().hearts).toBe(2);

    answers["POST /api/lives/live-1/comments"] = () => json(429, { success: false, message: "Too many requests" });
    await expect(controller.sendComment("again")).resolves.toBe("Too many requests");
  });

  it("ends when the host ends it", async () => {
    await join();

    pushComment(comment("end", "ended", null));

    expect(last().phase).toBe("ended");
    expect(peer().close).toHaveBeenCalled();
  });

  it("updates the viewer count every 15 s, and ends with the live", async () => {
    await join();

    await vi.advanceTimersByTimeAsync(15_000);
    expect(last().viewerCount).toBe(7);

    answers["POST /api/lives/live-1/watch/heartbeat"] = () => json(200, { success: true, data: { status: "ended", viewerCount: 0 } });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(last().phase).toBe("ended");
  });

  it("joins again when the video stalls for 10 s", async () => {
    await join();
    const first = peer();
    first.stalled = true;

    await vi.advanceTimersByTimeAsync(12_000);

    expect(sent("POST /api/lives/live-1/watch")).toHaveLength(2);
    expect(first.close).toHaveBeenCalled();
    expect(peer()).not.toBe(first);
    expect(last().phase).toBe("watching");
    // One subscription to comments for the whole visit.
    expect(subscribeComments).toHaveBeenCalledTimes(1);
  });

  it("keeps waiting for the host while the live is on, then ends with it", async () => {
    await join();
    answers["POST /api/lives/live-1/watch"] = () => json(502, { success: false, message: "Could not open the live. Please try again." });

    peer().set("failed");
    await vi.advanceTimersByTimeAsync(50_000);

    expect(sent("POST /api/lives/live-1/watch").length).toBeGreaterThan(4);
    expect(last().phase).toBe("reconnecting");

    // The host stayed away past a minute: the server ended the live.
    answers["POST /api/lives/live-1/watch"] = () => json(410, { success: false, message: "This live has ended" });
    await vi.advanceTimersByTimeAsync(15_000);

    expect(last().phase).toBe("ended");
  });

  it("gives up after two minutes without getting back in", async () => {
    await join();
    answers["POST /api/lives/live-1/watch"] = () => Promise.reject(new TypeError("offline"));
    answers["POST /api/lives/live-1/watch/heartbeat"] = () => Promise.reject(new TypeError("offline"));

    peer().set("failed");
    await vi.advanceTimersByTimeAsync(110_000);
    expect(last().phase).toBe("reconnecting");

    await vi.advanceTimersByTimeAsync(20_000);
    expect(last()).toMatchObject({ phase: "error", error: "Lost the live. Please try again." });
  });

  it("tries the first join again when the server had a hiccup", async () => {
    let calls = 0;
    const watch = answers["POST /api/lives/live-1/watch"];
    answers["POST /api/lives/live-1/watch"] = () =>
      ++calls === 1 ? json(502, { success: false, message: "Could not open the live. Please try again." }) : watch();
    const controller = makeController();

    const joined = controller.join("live-1");
    await vi.advanceTimersByTimeAsync(3_000);

    await expect(joined).resolves.toBeNull();
    expect(last().phase).toBe("watching");
    expect(sent("POST /api/lives/live-1/watch")).toHaveLength(2);
  });

  it("joins again when it was let go for going quiet; stops when no longer allowed", async () => {
    await join();
    answers["POST /api/lives/live-1/watch/heartbeat"] = () => json(403, { success: false, message: "Join the live first" });

    await vi.advanceTimersByTimeAsync(15_000);
    await vi.advanceTimersByTimeAsync(3_000);

    expect(sent("POST /api/lives/live-1/watch")).toHaveLength(2);
    expect(last().phase).toBe("watching");

    answers["POST /api/lives/live-1/watch"] = () => json(403, { success: false, message: "Only the host's friends can watch" });
    await vi.advanceTimersByTimeAsync(18_000);

    expect(last()).toMatchObject({ phase: "error", error: "Only the host's friends can watch" });
  });

  it("shows the server's reason when it can't join", async () => {
    answers["POST /api/lives/live-1/watch"] = () => json(403, { success: false, message: "Only the host's friends can watch" });
    const controller = makeController();

    await expect(controller.join("live-1")).resolves.toBe("Only the host's friends can watch");
    expect(last()).toMatchObject({ phase: "error", error: "Only the host's friends can watch" });

    answers["POST /api/lives/live-1/watch"] = () => json(410, { success: false, message: "This live has ended" });
    const late = makeController();
    await late.join("live-1");
    expect(last().phase).toBe("ended");
  });

  it("lets go of everything on leave", async () => {
    const controller = await join();

    controller.leave();

    expect(unsubscribe).toHaveBeenCalled();
    expect(peer().close).toHaveBeenCalled();
    const calls = fetcher.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher.mock.calls.length).toBe(calls);
  });
});
