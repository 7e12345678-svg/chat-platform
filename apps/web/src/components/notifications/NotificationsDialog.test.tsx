import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NotificationsDialog } from "./NotificationsDialog";

const sok = {
  id: "33333333-3333-4333-8333-333333333333",
  username: "sok",
  displayName: "Sok",
  avatarUrl: null,
};

describe("NotificationsDialog", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ success: true, data: {} }), { status: 200 }),
        ),
      ),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("says all caught up when there is nothing", () => {
    render(
      <NotificationsDialog
        open
        onClose={vi.fn()}
        incomingRequests={[]}
        unreadConversations={[]}
        onOpenConversation={vi.fn()}
        onFriendsChanged={vi.fn()}
      />,
    );

    expect(screen.getByText("You’re all caught up.")).toBeTruthy();
  });

  it("shows feed activity and opens it", () => {
    const onOpenActivity = vi.fn();
    const base = { actor: sok, commentId: null, thumbnailUrl: null, preview: null, createdAt: new Date().toISOString() };

    render(
      <NotificationsDialog
        open
        onClose={vi.fn()}
        incomingRequests={[]}
        unreadConversations={[]}
        onOpenConversation={vi.fn()}
        onFriendsChanged={vi.fn()}
        activity={[
          { ...base, id: "a1", kind: "post_reaction", postId: "p1", reaction: "😂", read: false, thumbnailUrl: "https://img.test/t.jpg" },
          { ...base, id: "a2", kind: "comment_reply", postId: "p1", reaction: null, read: true, preview: "Same here" },
          { ...base, id: "a3", kind: "follow", postId: null, reaction: null, read: true },
        ]}
        onOpenActivity={onOpenActivity}
      />,
    );

    expect(screen.getByText("Activity")).toBeTruthy();
    expect(screen.getByText("reacted 😂 to your post")).toBeTruthy();
    expect(screen.getByText(": Same here")).toBeTruthy();
    expect(screen.getAllByLabelText("Unread")).toHaveLength(1);

    fireEvent.click(screen.getByText("started following you"));
    expect(onOpenActivity).toHaveBeenCalledWith(expect.objectContaining({ id: "a3", kind: "follow" }));
  });

  it("opens an unread conversation", () => {
    const onOpenConversation = vi.fn();

    render(
      <NotificationsDialog
        open
        onClose={vi.fn()}
        incomingRequests={[]}
        unreadConversations={[
          { id: "c1", name: "Dara", unreadCount: 3, preview: "hello" },
        ]}
        onOpenConversation={onOpenConversation}
        onFriendsChanged={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Dara/ }));

    expect(onOpenConversation).toHaveBeenCalledWith("c1");
  });

  it("accepts a friend request", async () => {
    const onFriendsChanged = vi.fn();

    render(
      <NotificationsDialog
        open
        onClose={vi.fn()}
        incomingRequests={[{ id: "req-1", user: sok, createdAt: "" }]}
        unreadConversations={[]}
        onOpenConversation={vi.fn()}
        onFriendsChanged={onFriendsChanged}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Accept Sok" }));

    await waitFor(() => expect(onFriendsChanged).toHaveBeenCalled());
  });

  it("saves the sound setting", () => {
    render(
      <NotificationsDialog
        open
        onClose={vi.fn()}
        incomingRequests={[]}
        unreadConversations={[]}
        onOpenConversation={vi.fn()}
        onFriendsChanged={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("switch", { name: /Sound/ }));

    expect(
      JSON.parse(window.localStorage.getItem("chat-notification-settings")!),
    ).toMatchObject({ sound: false });
  });
});
