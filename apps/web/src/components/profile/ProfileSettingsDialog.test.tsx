import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const shrinkPhoto = vi.hoisted(() => vi.fn<(file: File, maxSide?: number) => Promise<File>>(async (file) => file));
vi.mock("@/lib/shrink-photo", () => ({ shrinkPhoto }));

import { ProfileSettingsDialog } from "./ProfileSettingsDialog";

const profile = {
  id: "11111111-1111-4111-8111-111111111111",
  username: "hongly",
  displayName: "Hongly",
  avatarUrl: null,
};

function respondWith(status: number, body: unknown) {
  return vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ProfileSettingsDialog", () => {
  it("saves only the changed fields", async () => {
    const saved = { ...profile, displayName: "Hongly S" };
    const fetchMock = respondWith(200, { success: true, data: saved });
    vi.stubGlobal("fetch", fetchMock);
    const onProfileChange = vi.fn();

    render(
      <ProfileSettingsDialog
        open
        profile={profile}
        onClose={vi.fn()}
        onProfileChange={onProfileChange}
      />,
    );

    const saveButton = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Display name"), {
      target: { value: "  Hongly S " },
    });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(onProfileChange).toHaveBeenCalledWith(saved);
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/profile",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ displayName: "Hongly S" }),
      }),
    );
    expect(await screen.findByText("Saved")).toBeTruthy();
  });

  it("shows the server error, e.g. a taken username", async () => {
    vi.stubGlobal(
      "fetch",
      respondWith(409, { success: false, message: "That username is already taken" }),
    );

    render(
      <ProfileSettingsDialog open profile={profile} onClose={vi.fn()} onProfileChange={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "taken_name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("That username is already taken")).toBeTruthy();
  });

  it("validates the username before sending", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ProfileSettingsDialog open profile={profile} onClose={vi.fn()} onProfileChange={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "ab" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByRole("alert").textContent).toMatch(/3–20 characters/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uploads a new photo", async () => {
    const updated = {
      ...profile,
      avatarUrl: "https://x.supabase.co/storage/v1/object/public/avatars/u/a.png",
    };
    const fetchMock = respondWith(200, { success: true, data: updated });
    vi.stubGlobal("fetch", fetchMock);
    const onProfileChange = vi.fn();

    render(
      <ProfileSettingsDialog
        open
        profile={profile}
        onClose={vi.fn()}
        onProfileChange={onProfileChange}
      />,
    );

    fireEvent.change(screen.getByLabelText("Upload photo"), {
      target: {
        files: [new File(["x"], "a.png", { type: "image/png" })],
      },
    });

    await waitFor(() => {
      expect(onProfileChange).toHaveBeenCalledWith(updated);
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/profile/avatar",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("makes a big camera photo small enough for a profile photo", async () => {
    const small = new File(["small"], "me.jpg", { type: "image/jpeg" });
    shrinkPhoto.mockResolvedValueOnce(small);
    const fetchMock = respondWith(200, { success: true, data: profile });
    vi.stubGlobal("fetch", fetchMock);
    const onProfileChange = vi.fn();
    render(<ProfileSettingsDialog open profile={profile} onClose={vi.fn()} onProfileChange={onProfileChange} />);

    const camera = new File(["camera"], "me.jpg", { type: "image/jpeg" });
    Object.defineProperty(camera, "size", { value: 6 * 1024 * 1024 });
    fireEvent.change(screen.getByLabelText("Upload photo"), { target: { files: [camera] } });

    await waitFor(() => expect(onProfileChange).toHaveBeenCalled());
    expect(shrinkPhoto).toHaveBeenCalledWith(camera, 512);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, { body: FormData }];
    expect((init.body.get("file") as File).size).toBe(small.size);
  });

  it("rejects an unsupported photo type without uploading", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ProfileSettingsDialog open profile={profile} onClose={vi.fn()} onProfileChange={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText("Upload photo"), {
      target: {
        files: [new File(["<svg/>"], "a.svg", { type: "image/svg+xml" })],
      },
    });

    expect(screen.getByRole("alert").textContent).toBe("Use a PNG, JPEG, WebP or GIF image");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
