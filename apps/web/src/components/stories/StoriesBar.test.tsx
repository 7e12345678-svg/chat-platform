import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { LiveFeed } from "@/lib/live/shared";
import type { Profile } from "@/lib/profiles/profile";
import type { StoryFeed } from "@/lib/stories";
import { TEST_LIVE } from "@/test/liveControllers";

import { StoriesBar } from "./StoriesBar";

afterEach(cleanup);

const me: Profile = { id: "me", username: "me", displayName: "Me", avatarUrl: null };
const sok: Profile = { id: "sok", username: "sok", displayName: "Sok", avatarUrl: null };
const stories: StoryFeed = {
  mine: null,
  friends: [{ user: sok, stories: [], hasUnseen: true }] as unknown as StoryFeed["friends"],
};
const NOT_READY: LiveFeed = { ready: false, mine: null, friends: [] };

function renderBar(lives?: LiveFeed) {
  const handlers = { onCreate: vi.fn(), onOpen: vi.fn(), onGoLive: vi.fn(), onWatchLive: vi.fn() };
  render(<StoriesBar feed={stories} me={me} lives={lives} {...handlers} />);
  return handlers;
}

describe("StoriesBar and lives", () => {
  it("has no Live button until Live is set up", () => {
    renderBar(NOT_READY);
    expect(screen.queryByRole("button", { name: "Go live" })).toBeNull();

    cleanup();
    renderBar();
    expect(screen.queryByRole("button", { name: "Go live" })).toBeNull();
  });

  it("offers to go live after your story", async () => {
    const { onGoLive } = renderBar({ ready: true, mine: null, friends: [] });

    const buttons = screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));
    expect(buttons.slice(0, 2)).toEqual(["Add to your story", "Go live"]);

    await userEvent.click(screen.getByRole("button", { name: "Go live" }));
    expect(onGoLive).toHaveBeenCalled();
  });

  it("puts friends who are live first, with the LIVE badge", async () => {
    const { onWatchLive } = renderBar({ ready: true, mine: null, friends: [TEST_LIVE] });

    const buttons = screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));
    expect(buttons).toEqual(["Add to your story", "Go live", "Dara is live", "Sok (new)"]);
    expect(screen.getByText("LIVE")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Dara is live" }));
    expect(onWatchLive).toHaveBeenCalledWith("live-1");
  });
});
