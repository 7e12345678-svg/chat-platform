import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AudioPlayer, formatAudioTime } from "./AudioPlayer";
import { ForwardDialog } from "./ForwardDialog";
import { ImageViewer } from "./ImageViewer";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AudioPlayer", () => {
  it("formats times", () => {
    expect(formatAudioTime(7)).toBe("0:07");
    expect(formatAudioTime(135)).toBe("2:15");
    expect(formatAudioTime(Infinity)).toBe("0:00");
  });

  it("shows the stored length of a voice message and plays it", async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);

    render(<AudioPlayer url="https://x/voice.webm" durationMs={65_000} voice />);

    expect(screen.getByText("🎤 1:05")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Play voice message" }));

    await waitFor(() => expect(play).toHaveBeenCalled());
  });

  it("shows the file name for audio files", () => {
    render(<AudioPlayer url="https://x/song.mp3" name="song.mp3" />);
    expect(screen.getByText("song.mp3")).toBeTruthy();
  });
});

describe("ImageViewer", () => {
  const images = [
    { id: "a", url: "https://x/a.png", caption: "Dara · 1:00 PM" },
    { id: "b", url: "https://x/b.png", caption: "You · 1:05 PM" },
  ];

  it("opens on the clicked photo and moves with arrows", () => {
    render(<ImageViewer images={images} startId="b" onClose={vi.fn()} />);

    expect(screen.getByText("2 / 2 · You · 1:05 PM")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Next photo" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.keyDown(window, { key: "ArrowLeft" });

    expect(screen.getByText("1 / 2 · Dara · 1:00 PM")).toBeTruthy();
  });

  it("closes with Escape", () => {
    const onClose = vi.fn();
    render(<ImageViewer images={images} startId="a" onClose={onClose} />);

    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalled();
  });

  it("stays closed for a photo of another chat", () => {
    render(<ImageViewer images={images} startId="zzz" onClose={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("ForwardDialog", () => {
  const conversations = [
    { id: "c1", name: "Dara" },
    { id: "c2", name: "Team" },
  ];

  it("filters chats and forwards to one", async () => {
    const onForward = vi.fn<(chat: string, id: string) => Promise<void>>(() => Promise.resolve());

    render(
      <ForwardDialog
        open
        preview="hello"
        conversations={conversations}
        onClose={vi.fn()}
        onForward={onForward}
      />,
    );

    fireEvent.change(screen.getByLabelText("Search chats"), { target: { value: "tea" } });
    expect(screen.queryByText("Dara")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Forward to Team" }));

    await waitFor(() => expect(onForward).toHaveBeenCalledWith("c2", expect.stringMatching(/^[0-9a-f-]{36}$/)));
    expect(await screen.findByText("Sent ✓")).toBeTruthy();
  });

  it("sends the same message on another try, so it can't arrive twice", async () => {
    const onForward = vi.fn<(chat: string, id: string) => Promise<string | void>>(async () => "Could not forward the message");
    render(<ForwardDialog open preview="hello" conversations={conversations} onClose={vi.fn()} onForward={onForward} />);

    fireEvent.click(screen.getByRole("button", { name: "Forward to Dara" }));
    await screen.findByText("Retry");
    fireEvent.click(screen.getByRole("button", { name: "Forward to Dara" }));
    fireEvent.click(screen.getByRole("button", { name: "Forward to Team" }));
    await waitFor(() => expect(onForward).toHaveBeenCalledTimes(3));

    const [first, again, other] = onForward.mock.calls.map(([, id]) => id);
    expect(again).toBe(first);
    expect(other).not.toBe(first);
  });

  it("shows the error and allows retry", async () => {
    render(
      <ForwardDialog
        open
        preview="hello"
        conversations={conversations}
        onClose={vi.fn()}
        onForward={() => Promise.resolve("You can't message this person.")}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Forward to Dara" }));

    expect(await screen.findByText("You can't message this person.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Forward to Dara" }).textContent).toBe("Retry");
  });
});
