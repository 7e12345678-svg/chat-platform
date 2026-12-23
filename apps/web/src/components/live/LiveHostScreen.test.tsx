import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiLiveComment } from "@/lib/live/shared";
import { TEST_LIVE, fakeHostController, testComment } from "@/test/liveControllers";

import { LiveHostScreen } from "./LiveHostScreen";

const comments = vi.hoisted(() => ({
  push: null as ((comment: ApiLiveComment) => void) | null,
  unsubscribe: vi.fn(),
}));

vi.mock("@/lib/live/live-comments", () => ({
  subscribeToLiveComments: (_liveId: string, onComment: (comment: ApiLiveComment) => void) => {
    comments.push = onComment;
    return { unsubscribe: comments.unsubscribe };
  },
}));

beforeEach(() => {
  comments.push = null;
  comments.unsubscribe.mockClear();
});

afterEach(cleanup);

describe("LiveHostScreen", () => {
  it("opens the camera, and goes live with the title", async () => {
    const host = fakeHostController({ phase: "preview" });
    render(<LiveHostScreen onClose={vi.fn()} controller={host.asController()} />);

    expect(host.openPreview).toHaveBeenCalled();
    expect(screen.getByText("Your friends can watch. It's saved for 30 days.")).toBeInTheDocument();
    const title = screen.getByRole("textbox", { name: "Add a title (optional)" });
    expect(title).toHaveAttribute("maxLength", "100");

    await userEvent.type(title, "Morning walk");
    await userEvent.click(screen.getByRole("button", { name: "Go live" }));

    expect(host.goLive).toHaveBeenCalledWith("Morning walk");
  });

  it("switches camera from the preview", async () => {
    const host = fakeHostController({ phase: "preview" });
    render(<LiveHostScreen onClose={vi.fn()} controller={host.asController()} />);

    await userEvent.click(screen.getByRole("button", { name: "Switch camera" }));

    expect(host.switchCamera).toHaveBeenCalled();
  });

  it("shows why it can't go live", () => {
    const host = fakeHostController({ phase: "preview", error: "You're already live" });
    render(<LiveHostScreen onClose={vi.fn()} controller={host.asController()} />);

    expect(screen.getByRole("alert")).toHaveTextContent("You're already live");
  });

  it("shows the live: viewers, comments and the controls", async () => {
    const host = fakeHostController({ phase: "live", live: TEST_LIVE, viewerCount: 23, recording: "on" });
    render(<LiveHostScreen onClose={vi.fn()} controller={host.asController()} />);

    expect(screen.getByText("LIVE")).toBeInTheDocument();
    expect(screen.getByLabelText("23 viewers")).toBeInTheDocument();
    expect(screen.queryByText("This live won't be saved")).toBeNull();

    act(() => comments.push?.(testComment("1", "hi!")));
    expect(screen.getByText("hi!")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(host.setMuted).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole("button", { name: "Turn camera off" }));
    expect(host.setCameraOff).toHaveBeenCalledWith(true);
  });

  it("asks before ending", async () => {
    const host = fakeHostController({ phase: "live", live: TEST_LIVE });
    render(<LiveHostScreen onClose={vi.fn()} controller={host.asController()} />);

    await userEvent.click(screen.getByRole("button", { name: "End" }));
    expect(screen.getByRole("alertdialog", { name: "End your live?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep going" }));
    expect(host.end).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "End" }));
    await userEvent.click(screen.getByRole("button", { name: "End live" }));
    expect(host.end).toHaveBeenCalled();
  });

  it("warns before the hour and says when it isn't saved", () => {
    const host = fakeHostController({ phase: "live", live: TEST_LIVE, warn: true, recording: "off" });
    render(<LiveHostScreen onClose={vi.fn()} controller={host.asController()} />);

    expect(screen.getByText("Your live ends in 5 minutes")).toBeInTheDocument();
    expect(screen.getByText("This live won't be saved")).toBeInTheDocument();
  });

  it("says when saving stopped, and that what was saved is kept", () => {
    const host = fakeHostController({ phase: "live", live: TEST_LIVE, recording: "failed" });
    render(<LiveHostScreen onClose={vi.fn()} controller={host.asController()} />);

    expect(screen.getByText("Saving stopped. What was saved so far is kept.")).toBeInTheDocument();
    expect(screen.queryByText("This live won't be saved")).toBeNull();
  });

  it("shows that the live is being saved after End, and can be closed", async () => {
    const onClose = vi.fn();
    const host = fakeHostController({ phase: "ending", live: TEST_LIVE, recording: "on" });
    render(<LiveHostScreen onClose={onClose} controller={host.asController()} />);

    expect(screen.getByText("Saving your live…")).toBeInTheDocument();
    expect(screen.queryByText("LIVE")).toBeNull();
    expect(screen.queryByRole("button", { name: "End" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("says at the end when only part of the live was saved", () => {
    const host = fakeHostController({ phase: "ended", live: TEST_LIVE, recording: "failed" });
    render(<LiveHostScreen onClose={vi.fn()} controller={host.asController()} />);

    expect(screen.getByText("Only part of this live was saved")).toBeInTheDocument();
  });

  it("shows the end, and closes", async () => {
    const onClose = vi.fn();
    const host = fakeHostController({ phase: "ended", live: TEST_LIVE, recording: "on", error: "Lost connection. The live has ended." });
    const { unmount } = render(<LiveHostScreen onClose={onClose} controller={host.asController()} />);

    expect(screen.getByText("Your live has ended")).toBeInTheDocument();
    expect(screen.getByText("Saved to your profile for 30 days")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Lost connection. The live has ended.");

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();

    unmount();
    expect(host.dispose).toHaveBeenCalled();
  });
});
