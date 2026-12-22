import { describe, expect, it } from "vitest";

import { baseMimeType, pickRecordingMimeType, voiceFileName } from "../voice-recorder";

describe("voice recorder helpers", () => {
  it("prefers MP4/AAC (plays on every phone, iPhone included), then WebM, then Ogg", () => {
    // Chrome 126+ and Safari: AAC in MP4.
    expect(pickRecordingMimeType(() => true)).toBe("audio/mp4;codecs=mp4a.40.2");
    // Safari without codec strings.
    expect(pickRecordingMimeType((type) => type === "audio/mp4")).toBe("audio/mp4");
    // Older Chrome: WebM/Opus.
    expect(pickRecordingMimeType((type) => type.startsWith("audio/webm"))).toBe("audio/webm;codecs=opus");
    // Firefox.
    expect(pickRecordingMimeType((type) => type.startsWith("audio/ogg"))).toBe("audio/ogg;codecs=opus");
    expect(pickRecordingMimeType(() => false)).toBeUndefined();
  });

  it("does not pick MP4 with Opus inside (older iPhones can't play it)", () => {
    // Chrome's plain "audio/mp4" records Opus; only the AAC codec string is safe.
    const chrome = (type: string) => type === "audio/mp4;codecs=mp4a.40.2" || type.startsWith("audio/webm");
    expect(pickRecordingMimeType(chrome)).toBe("audio/mp4;codecs=mp4a.40.2");
  });

  it("strips codecs from the type", () => {
    expect(baseMimeType("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(baseMimeType("audio/mp4;codecs=mp4a.40.2")).toBe("audio/mp4");
    expect(baseMimeType("Audio/MP4")).toBe("audio/mp4");
  });

  it("names the file after its format", () => {
    expect(voiceFileName("audio/webm;codecs=opus")).toBe("voice-message.webm");
    expect(voiceFileName("audio/mp4")).toBe("voice-message.m4a");
    expect(voiceFileName("audio/ogg")).toBe("voice-message.ogg");
  });
});

/* ------------------------------------------------------------
 * The hook, with a fake microphone and MediaRecorder.
 * ------------------------------------------------------------ */

import { act, renderHook } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import { useVoiceRecorder } from "../voice-recorder";

type Nav = Navigator & { audioSession?: { type: string } };

class FakeRecorder {
  static isTypeSupported = (type: string) => type === "audio/mp4;codecs=mp4a.40.2";
  static last: FakeRecorder | null = null;
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  startArgs: unknown[] = [];
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;

  constructor(_stream: MediaStream, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? "";
    FakeRecorder.last = this;
  }

  start(...args: unknown[]) {
    this.startArgs = args;
    this.state = "recording";
  }

  stop() {
    this.state = "inactive";
    // As in browsers: the last data first, then "stop".
    this.ondataavailable?.({ data: new Blob(["sound"], { type: this.mimeType }) });
    this.onstop?.();
  }
}

describe("useVoiceRecorder", () => {
  const stopTrack = vi.fn();

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete (navigator as Nav).audioSession;
    Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
    stopTrack.mockReset();
  });

  function setUp() {
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] }),
      },
      configurable: true,
    });
    (navigator as Nav).audioSession = { type: "auto" };
  }

  it("records one whole file (no chunks: Safari's chunked MP4 can be broken)", async () => {
    setUp();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { result } = renderHook(() => useVoiceRecorder());

    await act(async () => {
      expect(await result.current.start()).toBeNull();
    });

    expect(FakeRecorder.last?.startArgs).toEqual([]);
    expect((navigator as Nav).audioSession?.type).toBe("play-and-record");

    vi.advanceTimersByTime(1500);

    let recorded: Awaited<ReturnType<typeof result.current.stop>> = null;
    await act(async () => {
      recorded = await result.current.stop();
    });

    expect(recorded).not.toBeNull();
    expect(recorded!.file.type).toBe("audio/mp4");
    expect(recorded!.file.name).toBe("voice-message.m4a");
    expect(stopTrack).toHaveBeenCalled();
    // The microphone is off: voice messages play loud again.
    expect((navigator as Nav).audioSession?.type).toBe("auto");
  });

  it("gives the audio mode back when a recording is thrown away", async () => {
    setUp();
    const { result } = renderHook(() => useVoiceRecorder());

    await act(async () => {
      await result.current.start();
    });

    act(() => result.current.cancel());

    expect(stopTrack).toHaveBeenCalled();
    expect((navigator as Nav).audioSession?.type).toBe("auto");
  });
});
