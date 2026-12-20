import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StoryGroup } from "@/lib/stories";

import { StoryViewer } from "./StoryViewer";

const user = {
  id: "u1",
  username: "dara",
  displayName: "Dara",
  avatarUrl: null,
} as unknown as StoryGroup["user"];

const group: StoryGroup = {
  user,
  hasUnseen: true,
  stories: [
    {
      id: "s1",
      kind: "video",
      imageUrl: null,
      videoUrl: "https://storage/v.mp4",
      durationMs: 8000,
      text: "Beach day",
      background: "indigo",
      createdAt: "2026-12-20T08:00:00Z",
      expiresAt: "2026-12-21T08:00:00Z",
      viewed: false,
    },
    {
      id: "s2",
      kind: "text",
      imageUrl: null,
      text: "Second",
      background: "ocean",
      createdAt: "2026-12-20T08:01:00Z",
      expiresAt: "2026-12-21T08:01:00Z",
      viewed: false,
    },
  ],
};

const play = vi.fn(() => Promise.resolve());
const pause = vi.fn();

beforeEach(() => {
  Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: play });
  Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: pause });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("StoryViewer: video stories", () => {
  it("plays the video, toggles sound and moves on when it ends", async () => {
    const onSeen = vi.fn();

    render(
      <StoryViewer
        groups={[group]}
        startUserId="u1"
        currentUserId="me"
        onClose={vi.fn()}
        onSeen={onSeen}
        onDelete={vi.fn(async () => null)}
        loadViewers={vi.fn(async () => [])}
      />,
    );

    const video = screen.getByLabelText("Beach day") as HTMLVideoElement;
    expect(video.tagName).toBe("VIDEO");
    expect(video.getAttribute("src")).toBe("https://storage/v.mp4");
    expect(onSeen).toHaveBeenCalledWith("s1");

    fireEvent.loadedData(video);
    await vi.waitFor(() => expect(play).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Turn sound off" }));
    expect(screen.getByRole("button", { name: "Turn sound on" })).toBeTruthy();

    fireEvent.ended(video);
    expect(await screen.findByText("Second")).toBeTruthy();
  });
});
