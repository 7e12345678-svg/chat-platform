import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockMakeGif = vi.hoisted(() => vi.fn());

vi.mock("@/lib/chat/gif-maker", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/chat/gif-maker")>();
  return {
    ...actual,
    makeGif: mockMakeGif,
    photoFrames: vi.fn((files: Blob[]) => ({ kind: "photos", files })),
    videoFrames: vi.fn((file: Blob, start: number, length: number) => ({ kind: "video", file, start, length })),
  };
});

import { GifTooLargeError, photoFrames, videoFrames } from "@/lib/chat/gif-maker";
import { GifMaker } from "./GifMaker";

const GIF = new Blob(["GIF89a"], { type: "image/gif" });
const photo = (name: string) => new File(["x"], name, { type: "image/jpeg" });

function setup(onSave = vi.fn(async () => null as string | null)) {
  const onClose = vi.fn();
  render(<GifMaker open onClose={onClose} onSave={onSave} />);
  return { onClose, onSave, user: userEvent.setup() };
}

function addPhotos(...files: File[]) {
  fireEvent.change(screen.getByTestId("gif-photo-input"), { target: { files } });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockMakeGif.mockResolvedValue(GIF);
  let next = 0;
  URL.createObjectURL = vi.fn(() => `blob:test/${next++}`);
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
});

describe("GifMaker", () => {
  it("shows nothing when closed", () => {
    const { container } = render(<GifMaker open={false} onClose={vi.fn()} onSave={vi.fn()} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("offers a video or photos to start from", () => {
    setup();

    expect(screen.getByRole("button", { name: /From a video/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /From photos/ })).toBeInTheDocument();
  });

  it("needs at least two photos before making a GIF", async () => {
    setup();

    addPhotos(photo("a.jpg"));
    expect(screen.getByRole("button", { name: "Make GIF" })).toBeDisabled();

    addPhotos(photo("b.jpg"));
    expect(screen.getByRole("button", { name: "Make GIF" })).toBeEnabled();
  });

  it("makes the GIF from photos in the chosen order and speed", async () => {
    const { user } = setup();

    addPhotos(photo("a.jpg"), photo("b.jpg"), photo("c.jpg"));
    await user.click(screen.getByRole("button", { name: "Move photo 3 earlier" }));
    await user.click(screen.getByRole("button", { name: "Remove photo 1" }));
    await user.click(screen.getByRole("radio", { name: "Slow" }));
    await user.click(screen.getByRole("button", { name: "Make GIF" }));

    const files = vi.mocked(photoFrames).mock.calls[0][0] as File[];
    expect(files.map((file) => file.name)).toEqual(["c.jpg", "b.jpg"]);
    expect(mockMakeGif).toHaveBeenCalledWith(expect.anything(), 1000);
    expect(await screen.findByAltText("GIF preview")).toBeInTheDocument();
  });

  it("makes the GIF from the chosen part of a video", async () => {
    const { user } = setup();

    fireEvent.change(screen.getByTestId("gif-video-input"), {
      target: { files: [new File(["v"], "clip.mp4", { type: "video/mp4" })] },
    });
    const video = screen.getByLabelText("Video") as HTMLVideoElement;
    Object.defineProperty(video, "duration", { value: 12, configurable: true });
    fireEvent.loadedMetadata(video);

    fireEvent.change(screen.getByLabelText(/Start/), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText(/Length/), { target: { value: "2" } });
    await user.click(screen.getByRole("button", { name: "Make GIF" }));

    expect(videoFrames).toHaveBeenCalledWith(expect.any(File), 4, 2);
    expect(mockMakeGif).toHaveBeenCalledWith(expect.anything(), 100);
  });

  it("refuses a file that is not a video", () => {
    setup();

    fireEvent.change(screen.getByTestId("gif-video-input"), {
      target: { files: [new File(["x"], "doc.pdf", { type: "application/pdf" })] },
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Choose a video file.");
  });

  it("saves, or saves and sends, then closes", async () => {
    const { user, onSave, onClose } = setup();

    addPhotos(photo("a.jpg"), photo("b.jpg"));
    await user.click(screen.getByRole("button", { name: "Make GIF" }));
    await user.click(await screen.findByRole("button", { name: "Save and send" }));

    expect(onSave).toHaveBeenCalledWith(GIF, true);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("keeps the GIF and shows the error when saving fails", async () => {
    const { user, onClose } = setup(vi.fn(async () => "You can keep up to 60 GIFs. Delete one first."));

    addPhotos(photo("a.jpg"), photo("b.jpg"));
    await user.click(screen.getByRole("button", { name: "Make GIF" }));
    await user.click(await screen.findByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("60 GIFs");
    expect(screen.getByAltText("GIF preview")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says when the GIF comes out too big", async () => {
    mockMakeGif.mockRejectedValue(new GifTooLargeError());
    const { user } = setup();

    addPhotos(photo("a.jpg"), photo("b.jpg"));
    await user.click(screen.getByRole("button", { name: "Make GIF" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("too big");
  });
});
