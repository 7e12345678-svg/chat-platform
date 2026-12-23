import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  vi.unstubAllGlobals();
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
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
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

  it("loads a voice message only when it is played (its length is known)", () => {
    const { container, rerender } = render(<AudioPlayer url="https://x.test/v.webm" durationMs={3000} voice />);
    expect(container.querySelector("audio")).toHaveAttribute("preload", "none");

    // An audio file needs its length from the file itself.
    rerender(<AudioPlayer url="https://x.test/song.mp3" name="song.mp3" />);
    expect(container.querySelector("audio")).toHaveAttribute("preload", "metadata");
  });

  it("downloads the clip whole and plays it from memory when streaming it fails", async () => {
    // Chrome can't seek in some iPhone (Safari) WebM recordings it streams.
    // (A text body: jsdom's Blob can't be a Response body on every Node.)
    const fetchMock = vi.fn(async () => new Response("webm", { headers: { "Content-Type": "audio/webm" } }));
    vi.stubGlobal("fetch", fetchMock);
    URL.createObjectURL = vi.fn(() => "blob:voice");
    URL.revokeObjectURL = vi.fn();
    const { container } = render(<AudioPlayer url="https://x.test/v.webm" durationMs={3000} voice />);

    await act(async () => {
      fireEvent.click(playButton());
    });
    await act(async () => {
      fireEvent.error(container.querySelector("audio")!);
    });

    expect(fetchMock).toHaveBeenCalledWith("https://x.test/v.webm");
    // Reading the download takes a few turns (longer on older Node).
    await waitFor(() => expect(container.querySelector("audio")).toHaveAttribute("src", "blob:voice"));
    await waitFor(() => expect(playSpy).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Can't play this audio/i)).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("says it can't play only when the downloaded copy fails too", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("x", { headers: { "Content-Type": "audio/webm" } })));
    URL.createObjectURL = vi.fn(() => "blob:voice");
    URL.revokeObjectURL = vi.fn();
    const { container } = render(<AudioPlayer url="https://x.test/v.webm" durationMs={3000} voice />);

    await act(async () => {
      fireEvent.click(playButton());
    });
    await act(async () => {
      fireEvent.error(container.querySelector("audio")!);
    });
    // The downloaded copy is in place; now it fails too.
    await waitFor(() => expect(container.querySelector("audio")).toHaveAttribute("src", "blob:voice"));
    await act(async () => {
      fireEvent.error(container.querySelector("audio")!);
    });

    expect(screen.getByText(/Can't play this audio/i)).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("can play again once a new link for the clip arrives", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    playSpy.mockRejectedValueOnce(mediaError("NotSupportedError"));
    const { rerender } = render(<AudioPlayer url="https://x.test/v.webm?token=1" durationMs={3000} voice />);

    await act(async () => {
      fireEvent.click(playButton());
    });
    expect(screen.getByText(/Can't play this audio/i)).toBeInTheDocument();

    rerender(<AudioPlayer url="https://x.test/v.webm?token=2" durationMs={3000} voice />);
    expect(screen.queryByText(/Can't play this audio/i)).not.toBeInTheDocument();
    expect(playButton()).toBeEnabled();
  });
});

describe("AudioPlayer: voice speed", () => {
  beforeEach(() => window.localStorage.clear());

  const speedButton = () => screen.getByRole("button", { name: /Playback speed/ });
  const audioIn = (container: HTMLElement) => container.querySelector("audio")!;

  it("goes 1× → 1.5× → 2× → 1×, at once", () => {
    const { container } = render(<AudioPlayer url="https://x.test/v.m4a" durationMs={3000} voice />);
    expect(speedButton()).toHaveTextContent("1×");

    fireEvent.click(speedButton());
    expect(speedButton()).toHaveTextContent("1.5×");
    expect(audioIn(container).playbackRate).toBe(1.5);

    fireEvent.click(speedButton());
    expect(audioIn(container).playbackRate).toBe(2);
    // Loading a clip resets the speed to this one.
    expect(audioIn(container).defaultPlaybackRate).toBe(2);

    fireEvent.click(speedButton());
    expect(speedButton()).toHaveTextContent("1×");
    expect(audioIn(container).playbackRate).toBe(1);
  });

  it("applies to every voice message, and is remembered", () => {
    const first = render(
      <>
        <AudioPlayer url="https://x.test/1.m4a" durationMs={3000} voice />
        <AudioPlayer url="https://x.test/2.m4a" durationMs={3000} voice />
      </>,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /Playback speed/ })[0]);
    expect([...first.container.querySelectorAll("audio")].map((audio) => audio.playbackRate)).toEqual([1.5, 1.5]);
    first.unmount();

    const { container } = render(<AudioPlayer url="https://x.test/3.m4a" durationMs={3000} voice />);
    expect(audioIn(container).playbackRate).toBe(1.5);
  });

  it("leaves audio files (songs) at normal speed", () => {
    window.localStorage.setItem("chat:voice-speed", "2");
    const { container } = render(<AudioPlayer url="https://x.test/song.mp3" name="song.mp3" />);

    expect(screen.queryByRole("button", { name: /Playback speed/ })).not.toBeInTheDocument();
    expect(audioIn(container).playbackRate).toBe(1);
  });

  it("ignores a broken saved speed", () => {
    window.localStorage.setItem("chat:voice-speed", "99");
    const { container } = render(<AudioPlayer url="https://x.test/v.m4a" durationMs={3000} voice />);
    expect(audioIn(container).playbackRate).toBe(1);
  });
});
