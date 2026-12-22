import { afterEach, describe, expect, it, vi } from "vitest";

import { GroupCallController } from "./group-call-controller";
import { openCallMedia } from "./media";

function setSecure(value: boolean) {
  Object.defineProperty(window, "isSecureContext", { value, configurable: true });
}

afterEach(() => {
  setSecure(true);
  Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
});

const fakeStream = () => ({ getTracks: () => [], getAudioTracks: () => [], getVideoTracks: () => [] }) as unknown as MediaStream;

describe("openCallMedia", () => {
  it("asks for the front camera in video calls (some Android phones open the back one)", async () => {
    const getUserMedia = vi.fn().mockResolvedValue(fakeStream());

    await openCallMedia(true, { width: 1280, height: 720 }, getUserMedia);

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: "user" } },
    });
  });

  it("asks for the microphone only in voice calls", async () => {
    const getUserMedia = vi.fn().mockResolvedValue(fakeStream());

    await openCallMedia(false, { width: 640, height: 480 }, getUserMedia);

    expect(getUserMedia.mock.calls[0][0].video).toBe(false);
  });

  it("names the problem on http:// pages (phones testing over the LAN)", async () => {
    setSecure(false);
    await expect(openCallMedia(false, { width: 640, height: 480 })).rejects.toMatchObject({
      name: "InsecureContextError",
    });
  });

  it("names the problem in browsers without a microphone API", async () => {
    await expect(openCallMedia(false, { width: 640, height: 480 })).rejects.toMatchObject({
      name: "NotSupportedError",
    });
  });
});

describe("group call: camera / microphone problems", () => {
  const join = (getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream>) =>
    new GroupCallController({
      userId: "me",
      sendSignal: async () => null,
      api: {
        join: async () => ({ ok: true as const, otherIds: [] }),
        heartbeat: async () => true,
        leave: async () => undefined,
      },
      onChange: () => undefined,
      iceServers: [],
      getUserMedia,
    }).join("call-1", "g1", true);

  it("says when another app holds the camera", async () => {
    const busy = Object.assign(new Error("busy"), { name: "NotReadableError" });

    expect(await join(() => Promise.reject(busy))).toBe("Your camera or microphone is being used by another app.");
  });

  it("says a secure connection is needed on http://", async () => {
    setSecure(false);

    expect(await join()).toMatch(/secure connection/);
  });

  it("keeps its own wording for a blocked permission", async () => {
    const denied = Object.assign(new Error("denied"), { name: "NotAllowedError" });

    expect(await join(() => Promise.reject(denied))).toBe("Allow camera and microphone access to join.");
  });
});
