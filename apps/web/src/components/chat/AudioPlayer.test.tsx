import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import { AudioPlayer, formatAudioTime } from "./AudioPlayer";

type Nav = Navigator & { audioSession?: { type: string } };

function mediaError(name: string) {
  return Object.assign(new Error(name), { name });
}

let playSpy: ReturnType<typeof vi.fn<() => Promise<void>>>;

beforeEach(() => {
  playSpy = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => playSpy());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (navigator as Nav).audioSession;
});

const playButton = () => screen.getByRole("button", { name: /Play voice message|ចាក់/i });

describe("AudioPlayer", () => {
  it("formats times", () => {
    expect(formatAudioTime(7)).toBe("0:07");
    expect(formatAudioTime(135)).toBe("2:15");
    expect(formatAudioTime(Infinity)).toBe("0:00");
  });

  it("plays through the loudspeaker on iPhone (audio session 'playback')", async () => {
    (navigator as Nav).audioSession = { type: "auto" };
    render(<AudioPlayer url="https://x.test/v.m4a" durationMs={3000} voice />);

    await act(async () => {
      fireEvent.click(playButton());
    });

    expect(playSpy).toHaveBeenCalledTimes(1);
    expect((navigator as Nav).audioSession?.type).toBe("playback");
  });

  it("stays playable when a play is interrupted (another clip, a fast second tap)", async () => {
    playSpy.mockRejectedValueOnce(mediaError("AbortError"));
    render(<AudioPlayer url="https://x.test/v.webm" durationMs={3000} voice />);

    await act(async () => {
      fireEvent.click(playButton());
    });

    expect(screen.queryByText(/Can't play this audio/i)).not.toBeInTheDocument();
    expect(playButton()).toBeEnabled();
  });

  it("stays playable when the browser wants a tap first", async () => {
    playSpy.mockRejectedValueOnce(mediaError("NotAllowedError"));
    render(<AudioPlayer url="https://x.test/v.webm" durationMs={3000} voice />);

    await act(async () => {
      fireEvent.click(playButton());
    });

    expect(playButton()).toBeEnabled();
  });

  it("says so when the format can't be played", async () => {
    playSpy.mockRejectedValueOnce(mediaError("NotSupportedError"));
    render(<AudioPlayer url="https://x.test/v.webm" durationMs={3000} voice />);

    await act(async () => {
      fireEvent.click(playButton());
    });

    expect(screen.getByText(/Can't play this audio|មិនអាចចាក់/i)).toBeInTheDocument();
  });

  it("gives the loudspeaker back when the clip ends", async () => {
    (navigator as Nav).audioSession = { type: "auto" };
    const { container } = render(<AudioPlayer url="https://x.test/v.m4a" durationMs={3000} voice />);

    await act(async () => {
      fireEvent.click(playButton());
    });

    fireEvent.ended(container.querySelector("audio")!);
    expect((navigator as Nav).audioSession?.type).toBe("auto");
  });
});
