import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TEST_LIVE, fakeViewerController, testComment } from "@/test/liveControllers";

import { LiveViewerScreen } from "./LiveViewerScreen";

afterEach(cleanup);

describe("LiveViewerScreen", () => {
  it("joins the live, and leaves when closed", () => {
    const viewer = fakeViewerController();
    const { unmount } = render(<LiveViewerScreen liveId="live-1" onClose={vi.fn()} controller={viewer.asController()} />);

    expect(viewer.join).toHaveBeenCalledWith("live-1");
    expect(screen.getByText("Joining…")).toBeInTheDocument();

    unmount();
    expect(viewer.leave).toHaveBeenCalled();
  });

  it("shows the host, the viewer count and the comments", () => {
    const viewer = fakeViewerController({ phase: "watching", live: TEST_LIVE, viewerCount: 23, comments: [testComment("1", "hi!")] });
    render(<LiveViewerScreen liveId="live-1" onClose={vi.fn()} controller={viewer.asController()} />);

    expect(screen.getByText("Dara")).toBeInTheDocument();
    expect(screen.getByText("Morning walk")).toBeInTheDocument();
    expect(screen.getByText("LIVE")).toBeInTheDocument();
    expect(screen.getByLabelText("23 viewers")).toBeInTheDocument();
    expect(screen.getByText("hi!")).toBeInTheDocument();

    act(() => viewer.emit({ comments: [testComment("1", "hi!"), testComment("2", "so nice")] }));
    expect(screen.getByText("so nice")).toBeInTheDocument();
  });

  it("sends a comment and a heart", async () => {
    const viewer = fakeViewerController({ phase: "watching", live: TEST_LIVE });
    render(<LiveViewerScreen liveId="live-1" onClose={vi.fn()} controller={viewer.asController()} />);

    await userEvent.type(screen.getByRole("textbox", { name: "Comment…" }), "hello{Enter}");
    expect(viewer.sendComment).toHaveBeenCalledWith("hello");

    await userEvent.click(screen.getByRole("button", { name: "Send a heart" }));
    expect(viewer.sendHeart).toHaveBeenCalled();
  });

  it("says when the live ended", async () => {
    const onClose = vi.fn();
    const viewer = fakeViewerController({ phase: "watching", live: TEST_LIVE });
    render(<LiveViewerScreen liveId="live-1" onClose={onClose} controller={viewer.asController()} />);

    act(() => viewer.emit({ phase: "ended" }));

    expect(screen.getByText("Live ended")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    expect(onClose).toHaveBeenCalled();
  });

  it("shows why it can't be watched", () => {
    const viewer = fakeViewerController({ phase: "error", error: "Only the host's friends can watch" });
    render(<LiveViewerScreen liveId="live-1" onClose={vi.fn()} controller={viewer.asController()} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Only the host's friends can watch");
  });
});
