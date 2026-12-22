import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const shrinkPhoto = vi.hoisted(() => vi.fn(async (file: File) => file));
vi.mock("@/lib/shrink-photo", () => ({ shrinkPhoto }));

import { ThemeSheet } from "./ThemeSheet";

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const preview = () => screen.getByTestId("theme-preview");

describe("ThemeSheet", () => {
  it("only previews a tapped theme; Set theme saves it", async () => {
    const onSave = vi.fn().mockResolvedValue(null);
    const onClose = vi.fn();
    render(<ThemeSheet current={null} onClose={onClose} onSave={onSave} />);

    expect(screen.getByRole("button", { name: "Set theme" })).toBeDisabled();

    fireEvent.click(screen.getByRole("radio", { name: "Ocean" }));
    expect(preview()).toHaveAttribute("data-chat-theme", "ocean");
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set theme" }));
    });

    expect(onSave).toHaveBeenCalledWith({ kind: "preset", theme: "ocean" });
    expect(onClose).toHaveBeenCalled();
  });

  it("resets to the normal look with Default", async () => {
    const onSave = vi.fn().mockResolvedValue(null);
    render(<ThemeSheet current={{ id: "berry", accent: null, backgroundUrl: null }} onClose={vi.fn()} onSave={onSave} />);

    expect(screen.getByRole("radio", { name: "Berry" })).toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: "Default" }));
    expect(preview()).not.toHaveAttribute("data-chat-theme");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set theme" }));
    });

    expect(onSave).toHaveBeenCalledWith({ kind: "preset", theme: null });
  });

  it("stays open and says why when saving fails", async () => {
    const onClose = vi.fn();
    render(
      <ThemeSheet current={null} onClose={onClose} onSave={vi.fn().mockResolvedValue("Could not change the theme")} />,
    );

    fireEvent.click(screen.getByRole("radio", { name: "Night" }));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set theme" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Could not change the theme");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("uses a gallery photo, shrunk, with the chosen colour for my messages", async () => {
    const onSave = vi.fn().mockResolvedValue(null);
    const { container } = render(<ThemeSheet current={null} onClose={vi.fn()} onSave={onSave} />);
    const photo = new File([new Uint8Array([1])], "beach.jpg", { type: "image/jpeg" });

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.accept).toBe("image/jpeg,image/png,image/webp");

    await act(async () => {
      fireEvent.change(input, { target: { files: [photo] } });
    });

    await waitFor(() => expect(preview()).toHaveAttribute("data-chat-theme", "photo"));
    expect(shrinkPhoto).toHaveBeenCalledWith(photo, 1600);
    expect(preview().getAttribute("style")).toContain("blob:preview");

    fireEvent.click(screen.getByRole("radio", { name: "Pink" }));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set theme" }));
    });

    expect(onSave).toHaveBeenCalledWith({ kind: "photo", file: photo, accent: "pink" });
  });
});
