import { describe, expect, it } from "vitest";

import { baseMimeType, pickRecordingMimeType, voiceFileName } from "../voice-recorder";

describe("voice recorder helpers", () => {
  it("prefers WebM/Opus, then MP4 (Safari), then Ogg (Firefox)", () => {
    expect(pickRecordingMimeType(() => true)).toBe("audio/webm;codecs=opus");
    expect(pickRecordingMimeType((type) => type === "audio/mp4")).toBe("audio/mp4");
    expect(pickRecordingMimeType((type) => type.startsWith("audio/ogg"))).toBe("audio/ogg;codecs=opus");
    expect(pickRecordingMimeType(() => false)).toBeUndefined();
  });

  it("strips codecs from the type", () => {
    expect(baseMimeType("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(baseMimeType("Audio/MP4")).toBe("audio/mp4");
  });

  it("names the file after its format", () => {
    expect(voiceFileName("audio/webm;codecs=opus")).toBe("voice-message.webm");
    expect(voiceFileName("audio/mp4")).toBe("voice-message.m4a");
    expect(voiceFileName("audio/ogg")).toBe("voice-message.ogg");
  });
});
