import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shrinkPhoto = vi.hoisted(() => vi.fn(async (file: File) => file));
vi.mock("@/lib/shrink-photo", async (original) => ({
  ...(await original<typeof import("@/lib/shrink-photo")>()),
  canShrink: (file: { type: string }) => file.type === "image/jpeg",
  shrinkPhoto,
}));

import { CreateStoryDialog } from "./CreateStoryDialog";

const MB = 1024 * 1024;

function photo(type: string, bytes: number) {
  const file = new File(["photo"], `a.${type.split("/")[1]}`, { type });
  Object.defineProperty(file, "size", { value: bytes });
  return file;
}

function open() {
  const onCreate = vi.fn(async () => null);
  render(<CreateStoryDialog open onClose={vi.fn()} onCreate={onCreate} />);
  fireEvent.click(screen.getByRole("tab", { name: /Photo/ }));
  return onCreate;
}

const choose = (file: File) => fireEvent.change(screen.getByLabelText("Story photo or video"), { target: { files: [file] } });

beforeEach(() => {
  shrinkPhoto.mockClear();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:story", revokeObjectURL: () => undefined }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CreateStoryDialog", () => {
  it("shares a smaller copy of a big camera photo", async () => {
    const small = photo("image/jpeg", 300 * 1024);
    shrinkPhoto.mockResolvedValueOnce(small);
    const onCreate = open();

    const camera = photo("image/jpeg", 14 * MB);
    choose(camera);
    await waitFor(() => expect(document.querySelector('img[src="blob:story"]')).toBeTruthy());
    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() => expect(onCreate).toHaveBeenCalled());
    expect(shrinkPhoto).toHaveBeenCalledWith(camera);
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ kind: "image", file: small }), expect.any(Function));
  });

  it("still says no to a moving picture that is too big", async () => {
    open();
    choose(photo("image/gif", 14 * MB));
    expect((await screen.findByRole("alert")).textContent).toBe("Photos can be at most 10 MB");
  });
});
