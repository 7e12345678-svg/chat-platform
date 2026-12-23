import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiLiveRecording } from "@/lib/live/shared";

import { LiveRecordings } from "./LiveRecordings";

const DAY = 24 * 60 * 60 * 1000;

const recording = (id: string, title: string | null): ApiLiveRecording => ({
  id,
  title,
  startedAt: new Date(Date.now() - DAY).toISOString(),
  durationMs: 125_000,
  expiresAt: new Date(Date.now() + 29 * DAY - 60_000).toISOString(),
  mime: "video/mp4",
});

let replies: Record<string, (init?: RequestInit) => Response>;
const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });

beforeEach(() => {
  replies = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const reply = replies[`${init?.method ?? "GET"} ${url}`];
      return reply ? reply(init) : new Response(JSON.stringify({ success: false, message: "Not found" }), { status: 404 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("LiveRecordings", () => {
  it("lists the saved lives: title, length and days left", async () => {
    replies["GET /api/users/dara/lives"] = () => ok([recording("l1", "Morning walk"), recording("l2", null)]);
    render(<LiveRecordings userId="dara" isMe={false} />);

    expect(await screen.findByText("Morning walk")).toBeInTheDocument();
    expect(screen.getByText("Live video")).toBeInTheDocument();
    expect(screen.getAllByText("2:05")).toHaveLength(2);
    expect(screen.getAllByText("Deleted in 29 days")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /^Delete / })).toBeNull();
  });

  it("plays one from a signed link", async () => {
    replies["GET /api/users/dara/lives"] = () => ok([recording("l1", "Morning walk")]);
    replies["GET /api/lives/l1/recording"] = () => ok({ url: "https://r2.test/l1.mp4?sig", mime: "video/mp4" });
    const { container } = render(<LiveRecordings userId="dara" isMe={false} />);

    await userEvent.click(await screen.findByRole("button", { name: /Morning walk/ }));

    await waitFor(() => expect(container.ownerDocument.querySelector("video")).not.toBeNull());
    const video = container.ownerDocument.querySelector("video")!;
    expect(video.getAttribute("src")).toBe("https://r2.test/l1.mp4?sig");
    expect(video).toHaveAttribute("controls");
    expect(video).toHaveAttribute("playsInline");
  });

  it("says why one can't play", async () => {
    replies["GET /api/users/dara/lives"] = () => ok([recording("l1", "Morning walk")]);
    replies["GET /api/lives/l1/recording"] = () =>
      new Response(JSON.stringify({ success: false, message: "This live video is no longer available" }), { status: 404 });
    render(<LiveRecordings userId="dara" isMe={false} />);

    await userEvent.click(await screen.findByRole("button", { name: /Morning walk/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This live video is no longer available");
  });

  it("lets the owner delete one, after asking", async () => {
    replies["GET /api/users/me/lives"] = () => ok([recording("l1", "Morning walk")]);
    replies["DELETE /api/lives/l1"] = () => ok(null);
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    render(<LiveRecordings userId="me" isMe />);

    await userEvent.click(await screen.findByRole("button", { name: "Delete Morning walk" }));
    expect(confirm).toHaveBeenCalled();
    expect(screen.getByText("Morning walk")).toBeInTheDocument();

    confirm.mockReturnValue(true);
    await userEvent.click(screen.getByRole("button", { name: "Delete Morning walk" }));

    await waitFor(() => expect(screen.queryByText("Morning walk")).toBeNull());
    expect(screen.getByText("No live videos yet")).toBeInTheDocument();
  });

  it("says when there is nothing to show", async () => {
    replies["GET /api/users/dara/lives"] = () => ok([]);
    render(<LiveRecordings userId="dara" isMe={false} />);

    expect(await screen.findByText("No live videos yet")).toBeInTheDocument();
    expect(screen.getByText("Only friends can see live videos")).toBeInTheDocument();
  });
});
