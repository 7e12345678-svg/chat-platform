import { describe, expect, it } from "vitest";

import { createRecordingMirror } from "@/lib/live/recording-mirror";

describe("createRecordingMirror", () => {
  it("records the camera itself where a canvas can't be recorded", () => {
    const stream = { getVideoTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;

    const mirror = createRecordingMirror(stream);

    expect(mirror.stream).toBe(stream);
    expect(() => {
      mirror.setVideo(null);
      mirror.stop();
    }).not.toThrow();
  });
});
