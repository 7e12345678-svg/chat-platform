import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FriendsOverview } from "@/lib/friends/friends";

import { FriendsDialog } from "./FriendsDialog";

const profile = (id: string, name: string) => ({
  id,
  username: name.toLowerCase(),
  displayName: name,
  avatarUrl: null,
});

const dara = profile("22222222-2222-4222-8222-222222222222", "Dara");
const sok = profile("33333333-3333-4333-8333-333333333333", "Sok");
const vann = profile("44444444-4444-4444-8444-444444444444", "Vann");

const overview: FriendsOverview = {
  friends: [{ ...dara, requestId: "req-friend" }],
  incoming: [{ id: "req-in", user: sok, createdAt: "2026-12-19T00:00:00Z" }],
  outgoing: [],
  blocked: [vann],
};

const okResponse = (data: unknown = {}) =>
  Promise.resolve(
    new Response(JSON.stringify({ success: true, data }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );

describe("FriendsDialog", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(() => okResponse());
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("opens on Requests when someone is waiting", () => {
    render(
      <FriendsDialog open overview={overview} onClose={vi.fn()} onChanged={vi.fn()} />,
    );

    expect(screen.getByRole("tab", { name: /Requests/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Sok")).toBeTruthy();
  });

  it("accepts a request and tells the page to reload", async () => {
    const onChanged = vi.fn();

    render(
      <FriendsDialog open overview={overview} onClose={vi.fn()} onChanged={onChanged} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Accept Sok" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/friends/requests/req-in",
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("lists friends with Message and Unfriend", async () => {
    const onMessage = vi.fn(() => Promise.resolve());

    render(
      <FriendsDialog
        open
        initialTab="friends"
        overview={overview}
        onClose={vi.fn()}
        onChanged={vi.fn()}
        onMessage={onMessage}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Message" }));
    await waitFor(() => expect(onMessage).toHaveBeenCalledWith(overview.friends[0]));

    fireEvent.click(screen.getByRole("button", { name: "Unfriend Dara" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/friends/requests/req-friend",
        expect.objectContaining({ method: "DELETE" }),
      ),
    );
  });

  it("unblocks from the Blocked tab", async () => {
    render(
      <FriendsDialog
        open
        initialTab="blocked"
        overview={overview}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Unblock Vann" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/blocks/${vann.id}`,
        expect.objectContaining({ method: "DELETE" }),
      ),
    );
  });

  it("shows the error from a failed action", async () => {
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(
        new Response(JSON.stringify({ success: false, message: "Nope" }), {
          status: 403,
        }),
      ),
    );

    const onChanged = vi.fn();

    render(
      <FriendsDialog open overview={overview} onClose={vi.fn()} onChanged={onChanged} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Decline Sok" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Nope");
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("searches people and sends a friend request", async () => {
    const stranger = profile("55555555-5555-4555-8555-555555555555", "Mony");

    fetchMock.mockImplementation((url: string) =>
      url.startsWith("/api/users/search")
        ? okResponse([stranger, dara])
        : okResponse({ status: "pending" }),
    );

    render(
      <FriendsDialog
        open
        initialTab="add"
        overview={overview}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Search people"), {
      target: { value: "mo" },
    });

    await screen.findByText("Mony");
    // Dara is already a friend: no button.
    expect(screen.getByText("Friends", { selector: "span" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add friend" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/friends/requests",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ userId: stranger.id }),
        }),
      ),
    );
  });

  it("with no friends yet, suggests people to add", async () => {
    fetchMock.mockImplementation((url: string) =>
      okResponse(
        url === "/api/users/suggestions" ? [{ ...sok, isFollowing: false, followsMe: false, mutualCount: 2 }] : {},
      ),
    );
    const onChanged = vi.fn();

    render(
      <FriendsDialog
        open
        initialTab="friends"
        overview={{ friends: [], incoming: [], outgoing: [], blocked: [] }}
        onClose={vi.fn()}
        onChanged={onChanged}
      />,
    );

    expect(await screen.findByText("2 mutual friends")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add friend" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/friends/requests",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ userId: sok.id }) }),
    );
  });
});
