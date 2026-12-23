import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LiveHostController, type LiveHostSnapshot } from "@/lib/live/host-controller";
import type { LiveRecording } from "@/lib/live/recording";

/* ---------------- fakes ---------------- */

class FakeTrack {
  enabled = true;
  readyState = "live";
  stop = vi.fn(() => {
    this.readyState = "ended";
  });
  constructor(
    public kind: "audio" | "video",
    public label: string = kind,
  ) {}
  getSettings() {
    return { width: 1280, height: 720 };
  }
}

class FakeMediaStream {
  constructor(private tracks: FakeTrack[] = []) {}
  getTracks() {
    return [...this.tracks];
  }
  getAudioTracks() {
    return this.tracks.filter((track) => track.kind === "audio");
  }
  getVideoTracks() {
    return this.tracks.filter((track) => track.kind === "video");
  }
}

class FakePeer {
  static all: FakePeer[] = [];
  transceivers: { mid: string | null; direction: string; sender: { track: FakeTrack; replaceTrack: ReturnType<typeof vi.fn> } }[] = [];
  connectionState = "new";
  iceGatheringState = "complete";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  close = vi.fn();
  private listeners = new Map<string, (() => void)[]>();

  constructor(public config: RTCConfiguration) {
    FakePeer.all.push(this);
  }

  addTransceiver(track: FakeTrack, init: { direction: string }) {
    const sender = {
      track,
      replaceTrack: vi.fn(async (next: FakeTrack) => {
        sender.track = next;
      }),
    };
    const transceiver = { mid: null as string | null, direction: init.direction, sender };
    this.transceivers.push(transceiver);
    return transceiver;
  }

  async createOffer() {
    return { type: "offer" as const, sdp: `offer-sdp-${FakePeer.all.indexOf(this) + 1}` };
  }

  async setLocalDescription(description: RTCSessionDescriptionInit) {
    this.localDescription = description;
    this.transceivers.forEach((transceiver, index) => {
      transceiver.mid = String(index);
    });
  }

  async setRemoteDescription(description: RTCSessionDescriptionInit) {
    this.remoteDescription = description;
  }

  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener() {}

  set(state: string) {
    this.connectionState = state;
    for (const listener of this.listeners.get("connectionstatechange") ?? []) listener();
  }
}

class FakeRecording {
  static all: FakeRecording[] = [];
  started = false;
  failed = false;
  finish = vi.fn(async () => [{ partNumber: 1, etag: '"e-1"' }]);
  stop = vi.fn(async () => {});
  cancel = vi.fn();
  constructor(
    public stream: unknown,
    public mime: string,
    public signPart: (partNumber: number) => Promise<string>,
    public options: { onFailed?: () => void },
  ) {
    FakeRecording.all.push(this);
  }
  start() {
    this.started = true;
  }
}

/* ---------------- the server ---------------- */

const LIVE = {
  id: "live-1",
  host: { id: "me", username: "dara", displayName: "Dara", avatarUrl: null },
  title: "Hi",
  status: "live",
  startedAt: "2026-12-22T10:00:00.000Z",
  endedAt: null,
  viewerCount: 0,
};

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

/* ---------------- set up ---------------- */

let camera: FakeTrack;
let microphone: FakeTrack;
const getUserMedia = vi.fn();
const mirror = { stream: new FakeMediaStream(), setVideo: vi.fn(), stop: vi.fn() };
let snapshots: LiveHostSnapshot[];

function makeController() {
  const controller = new LiveHostController({
    fetcher,
    getUserMedia,
    createPeer: (config) => new FakePeer(config) as unknown as RTCPeerConnection,
    Recording: FakeRecording as unknown as typeof LiveRecording,
    mirrorForRecording: () => mirror as never,
    isTypeSupported: (type) => type.startsWith("video/mp4"),
    loadIce: async () => [{ urls: "stun:stun.example" }],
  });
  controller.subscribe((snapshot) => snapshots.push(snapshot));
  return controller;
}

const last = () => snapshots.at(-1)!;
const peer = () => FakePeer.all.at(-1)!;

async function goLive(controller = makeController()) {
  await controller.openPreview();
  await expect(controller.goLive("Hi")).resolves.toBeNull();
  return controller;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date("2026-12-22T10:00:00.000Z"));
  vi.stubGlobal("MediaStream", FakeMediaStream);
  FakePeer.all = [];
  FakeRecording.all = [];
  snapshots = [];
  fetcher.mockClear();
  mirror.setVideo.mockClear();
  mirror.stop.mockClear();
  camera = new FakeTrack("video", "front");
  microphone = new FakeTrack("audio");
  getUserMedia.mockReset();
  getUserMedia.mockImplementation(async (constraints: MediaStreamConstraints) =>
    constraints.audio ? new FakeMediaStream([microphone, camera]) : new FakeMediaStream([new FakeTrack("video", "back")]),
  );
  answers = {
    "POST /api/lives": () => json(201, { success: true, data: { live: LIVE, answer: "answer-sdp", recording: true } }),
    "POST /api/lives/live-1/heartbeat": () => json(200, { success: true, data: { status: "live", viewerCount: 4 } }),
    "POST /api/lives/live-1/end": () => json(200, { success: true, data: { status: "ended" } }),
    "PUT /api/lives/live-1": () => json(200, { success: true, data: { answer: "answer-2" } }),
    "POST /api/lives/live-1/parts": () => json(200, { success: true, data: { url: "https://r2.example/p" } }),
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/* ---------------- tests ---------------- */

describe("LiveHostController", () => {
  it("opens the front camera for the preview", async () => {
    const controller = makeController();

    await controller.openPreview();

    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        audio: expect.anything(),
        video: expect.objectContaining({ facingMode: { ideal: "user" }, width: { ideal: 1280 }, height: { ideal: 720 } }),
      }),
    );
    expect(last()).toMatchObject({ phase: "preview", facing: "user", error: null });
    expect(last().stream?.getTracks()).toEqual([microphone, camera]);
  });

  it("says why the camera can't open", async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
    const controller = makeController();

    await controller.openPreview();

    expect(last().phase).toBe("error");
    expect(last().error).toMatch(/blocked/);
  });

  it("goes live: posts the offer with mids 0 and 1 and the chosen mime, applies the answer, starts recording", async () => {
    await goLive();

    expect(sent("POST /api/lives")).toEqual([
      { title: "Hi", offer: "offer-sdp-1", mids: { audio: "0", video: "1" }, mime: "video/mp4;codecs=avc1,mp4a.40.2" },
    ]);
    expect(peer().config.iceServers).toEqual([{ urls: "stun:stun.example" }]);
    expect(peer().transceivers.map((t) => [t.direction, t.sender.track.kind])).toEqual([
      ["sendonly", "audio"],
      ["sendonly", "video"],
    ]);
    expect(peer().remoteDescription).toEqual({ type: "answer", sdp: "answer-sdp" });

    const [recording] = FakeRecording.all;
    expect(recording.stream).toBe(mirror.stream);
    expect(recording.mime).toBe("video/mp4;codecs=avc1,mp4a.40.2");
    expect(recording.started).toBe(true);
    await expect(recording.signPart(2)).resolves.toBe("https://r2.example/p");
    expect(sent("POST /api/lives/live-1/parts")).toEqual([{ partNumber: 2 }]);

    expect(last()).toMatchObject({ phase: "live", live: { id: "live-1" }, recording: "on" });
  });

  it("goes live without saving when storage is off", async () => {
    answers["POST /api/lives"] = () => json(201, { success: true, data: { live: LIVE, answer: "answer-sdp", recording: false } });

    await goLive();

    expect(FakeRecording.all).toHaveLength(0);
    expect(last().recording).toBe("off");
  });

  it("shows when the recording fails, and the live goes on", async () => {
    await goLive();

    FakeRecording.all[0].options.onFailed?.();

    expect(last()).toMatchObject({ phase: "live", recording: "failed" });
  });

  it("goes back to the preview with the server's reason", async () => {
    answers["POST /api/lives"] = () => json(409, { success: false, message: "You're already live" });
    const controller = makeController();
    await controller.openPreview();

    await expect(controller.goLive("Hi")).resolves.toBe("You're already live");

    expect(last()).toMatchObject({ phase: "preview", error: "You're already live" });
    expect(peer().close).toHaveBeenCalled();
    expect(camera.stop).not.toHaveBeenCalled();
  });

  it("mutes the microphone and turns the camera off", async () => {
    const controller = await goLive();

    controller.setMuted(true);
    controller.setCameraOff(true);
    expect(microphone.enabled).toBe(false);
    expect(camera.enabled).toBe(false);
    expect(last()).toMatchObject({ muted: true, cameraOff: true });

    controller.setMuted(false);
    controller.setCameraOff(false);
    expect(microphone.enabled).toBe(true);
    expect(camera.enabled).toBe(true);
  });

  it("switches camera by replacing the video track, without restarting the recorder", async () => {
    const controller = await goLive();

    await controller.switchCamera();

    expect(getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: "environment" } },
    });
    const back = peer().transceivers[1].sender.track;
    expect(back.label).toBe("back");
    expect(peer().transceivers[1].sender.replaceTrack).toHaveBeenCalledWith(back);
    expect(mirror.setVideo).toHaveBeenCalledWith(back);
    expect(camera.stop).toHaveBeenCalled();
    expect(FakeRecording.all).toHaveLength(1);
    expect(last().facing).toBe("environment");
    expect(last().stream?.getTracks()).toEqual([microphone, back]);
  });

  it("updates the viewer count every 15 s, and stops when the server ended it", async () => {
    await goLive();

    await vi.advanceTimersByTimeAsync(15_000);
    expect(last().viewerCount).toBe(4);

    answers["POST /api/lives/live-1/heartbeat"] = () => json(200, { success: true, data: { status: "ended", viewerCount: 0 } });
    await vi.advanceTimersByTimeAsync(15_000);

    expect(last().phase).toBe("ended");
    expect(sent("POST /api/lives/live-1/end")).toHaveLength(0);
    // The server already saved what was uploaded.
    expect(FakeRecording.all[0].cancel).toHaveBeenCalled();
    expect(camera.stop).toHaveBeenCalled();
  });

  it("warns at 55 minutes and ends at 60", async () => {
    await goLive();

    await vi.advanceTimersByTimeAsync(55 * 60_000);
    expect(last()).toMatchObject({ phase: "live", warn: true });

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(sent("POST /api/lives/live-1/end")).toHaveLength(1);
    expect(last().phase).toBe("ended");
  });

  it("publishes again after a 5 s disconnect", async () => {
    await goLive();
    const first = peer();

    first.set("disconnected");
    await vi.advanceTimersByTimeAsync(4_000);
    expect(sent("PUT /api/lives/live-1")).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(last().phase).toBe("reconnecting");
    expect(sent("PUT /api/lives/live-1")).toEqual([{ offer: "offer-sdp-2", mids: { audio: "0", video: "1" } }]);
    expect(first.close).toHaveBeenCalled();
    expect(peer()).not.toBe(first);
    expect(peer().remoteDescription).toEqual({ type: "answer", sdp: "answer-2" });

    peer().set("connected");
    expect(last().phase).toBe("live");

    // Recovered: no end after 30 s.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent("POST /api/lives/live-1/end")).toHaveLength(0);
  });

  it("ends the live after 30 s without recovery", async () => {
    await goLive();
    answers["PUT /api/lives/live-1"] = () => Promise.reject(new TypeError("offline"));

    peer().set("failed");
    await vi.advanceTimersByTimeAsync(30_000);

    expect(sent("PUT /api/lives/live-1").length).toBeGreaterThan(1);
    expect(sent("POST /api/lives/live-1/end")).toHaveLength(1);
    expect(last()).toMatchObject({ phase: "ended", error: "Lost connection. The live has ended." });
  });

  it("ends with the recorder's parts and lets the camera go", async () => {
    const controller = await goLive();

    await controller.end();

    expect(FakeRecording.all[0].finish).toHaveBeenCalled();
    expect(sent("POST /api/lives/live-1/end")).toEqual([{ parts: [{ partNumber: 1, etag: '"e-1"' }] }]);
    expect(peer().close).toHaveBeenCalled();
    expect(mirror.stop).toHaveBeenCalled();
    expect(camera.stop).toHaveBeenCalled();
    expect(microphone.stop).toHaveBeenCalled();
    expect(last().phase).toBe("ended");

    // No more heartbeats.
    const calls = fetcher.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher.mock.calls.length).toBe(calls);
  });

  it("stops broadcasting at once on End, and keeps the live up while the last parts upload", async () => {
    const controller = await goLive();
    let uploaded: (parts: { partNumber: number; etag: string }[]) => void = () => {};
    FakeRecording.all[0].finish.mockImplementation(() => new Promise((resolve) => (uploaded = resolve)));

    const ended = controller.end();
    await vi.advanceTimersByTimeAsync(0);

    expect(FakeRecording.all[0].stop).toHaveBeenCalled();
    expect(camera.stop).toHaveBeenCalled();
    expect(peer().close).toHaveBeenCalled();
    expect(last()).toMatchObject({ phase: "ending", stream: null });
    expect(sent("POST /api/lives/live-1/end")).toHaveLength(0);

    // Saving takes a while: the server mustn't think the host is gone.
    const beats = sent("POST /api/lives/live-1/heartbeat").length;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(sent("POST /api/lives/live-1/heartbeat").length).toBe(beats + 1);

    uploaded([{ partNumber: 1, etag: '"e-1"' }]);
    await ended;

    expect(sent("POST /api/lives/live-1/end")).toEqual([{ parts: [{ partNumber: 1, etag: '"e-1"' }] }]);
    expect(last()).toMatchObject({ phase: "ended", recording: "on" });
    const calls = fetcher.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher.mock.calls.length).toBe(calls);
  });

  it("says at the end whether part or none of a failed recording was saved", async () => {
    const controller = await goLive();
    FakeRecording.all[0].options.onFailed?.();
    await controller.end();
    expect(last()).toMatchObject({ phase: "ended", recording: "failed" });

    const other = await goLive();
    FakeRecording.all[1].options.onFailed?.();
    FakeRecording.all[1].finish.mockResolvedValue([]);
    await other.end();
    expect(last()).toMatchObject({ phase: "ended", recording: "off" });
  });

  it("ends the live when the page is closed", async () => {
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { ...navigator, sendBeacon });
    await goLive();

    window.dispatchEvent(new Event("pagehide"));

    expect(sendBeacon).toHaveBeenCalledWith("/api/lives/live-1/end", expect.any(Blob));
  });

  it("lets the camera go when closed from the preview", async () => {
    const controller = makeController();
    await controller.openPreview();

    controller.dispose();

    expect(camera.stop).toHaveBeenCalled();
    expect(microphone.stop).toHaveBeenCalled();
  });
});
