import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import { StickerPicker } from "./StickerPicker";

const GIF_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GIF_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

let tenorEnabled = false;
let deleteOk = true;

const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  if (url === "/api/gifs/mine") {
    return json({
      success: true,
      data: { gifs: [{ id: GIF_1, url: "https://signed.test/1.gif" }, { id: GIF_2, url: "https://signed.test/2.gif" }] },
    });
  }

  if (url.startsWith("/api/gifs/mine/") && init?.method === "DELETE") {
    return deleteOk ? json({ success: true, data: { id: GIF_1 } }) : json({ success: false, message: "x" }, 500);
  }

  if (url.startsWith("/api/gifs?")) {
    return json({
      success: true,
      data: tenorEnabled
        ? { enabled: true, results: [{ id: "t1", url: "https://media.tenor.com/a.gif", previewUrl: "https://media.tenor.com/a-s.gif", title: "cat" }] }
        : { enabled: false, results: [] },
    });
  }

  return json({ success: false }, 404);
});

function open(props: Partial<React.ComponentProps<typeof StickerPicker>> = {}) {
  const handlers = {
    onSendSticker: vi.fn(),
    onSendGif: vi.fn(),
    onSendMyGif: vi.fn(),
    onCreateGif: vi.fn(),
    onClose: vi.fn(),
    ...props,
  };
  render(<StickerPicker {...handlers} />);
  fireEvent.click(screen.getByRole("button", { name: "GIFs" }));
  return handlers;
}

beforeEach(() => {
  tenorEnabled = false;
  deleteOk = true;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("StickerPicker GIFs", () => {
  it("shows my GIFs and a Create tile first", async () => {
    const handlers = open();

    expect(await screen.findByRole("button", { name: "Send my GIF 1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(handlers.onCreateGif).toHaveBeenCalled();
  });

  it("sends one of my GIFs and closes", async () => {
    const handlers = open();

    fireEvent.click(await screen.findByRole("button", { name: "Send my GIF 2" }));

    expect(handlers.onSendMyGif).toHaveBeenCalledWith({ id: GIF_2, url: expect.stringContaining("https://") });
    expect(handlers.onClose).toHaveBeenCalled();
  });

  it("deletes a GIF after asking", async () => {
    open();

    fireEvent.click(await screen.findByRole("button", { name: "Delete my GIF 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryAllByRole("button", { name: /Send my GIF/ })).toHaveLength(1));
    expect(fetchMock).toHaveBeenCalledWith(`/api/gifs/mine/${GIF_1}`, { method: "DELETE" });
  });

  it("puts the GIF back when deleting fails", async () => {
    deleteOk = false;
    open();

    fireEvent.click(await screen.findByRole("button", { name: "Delete my GIF 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(await screen.findByText("Could not delete the GIF")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Send my GIF/ })).toHaveLength(2);
  });

  it("hides Tenor search when it isn't set up, without an error", async () => {
    open();

    await screen.findByRole("button", { name: "Send my GIF 1" });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/gifs\?/), expect.anything()));

    expect(screen.queryByText("GIF search is not set up on this server.")).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("shows Tenor search below my GIFs when it is set up", async () => {
    tenorEnabled = true;
    const handlers = open();

    fireEvent.click(await screen.findByRole("button", { name: "Send GIF cat" }));

    expect(handlers.onSendGif).toHaveBeenCalledWith("https://media.tenor.com/a.gif");
    expect(screen.getByRole("searchbox")).toBeInTheDocument();
  });

  it("has a GIF tab with only my GIFs (no Tenor)", async () => {
    open({ onSendGif: undefined });

    expect(await screen.findByRole("button", { name: "Send my GIF 1" })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringMatching(/^\/api\/gifs\?/), expect.anything());
  });
});
