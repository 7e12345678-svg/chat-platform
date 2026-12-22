import { afterEach, describe, expect, it } from "vitest";

import { releaseAudioSessionType, setAudioSessionType } from "./audio-session";

type Nav = Navigator & { audioSession?: { type: string } };

afterEach(() => {
  delete (navigator as Nav).audioSession;
});

describe("audio session", () => {
  it("does nothing where the browser has no audioSession", () => {
    expect(() => setAudioSessionType("playback")).not.toThrow();
    expect(() => releaseAudioSessionType("playback")).not.toThrow();
  });

  it("switches the mode (Safari)", () => {
    (navigator as Nav).audioSession = { type: "auto" };

    setAudioSessionType("playback");
    expect((navigator as Nav).audioSession?.type).toBe("playback");

    releaseAudioSessionType("playback");
    expect((navigator as Nav).audioSession?.type).toBe("auto");
  });

  it("leaves a mode set by someone else alone on release", () => {
    (navigator as Nav).audioSession = { type: "play-and-record" };

    releaseAudioSessionType("playback");
    expect((navigator as Nav).audioSession?.type).toBe("play-and-record");
  });

  it("survives a browser that refuses the change", () => {
    const session = {
      get type() {
        return "auto";
      },
      set type(_value: string) {
        throw new Error("InvalidStateError");
      },
    };
    (navigator as Nav).audioSession = session;

    expect(() => setAudioSessionType("playback")).not.toThrow();
  });
});
