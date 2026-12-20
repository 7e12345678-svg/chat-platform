import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/chat/realtime", () => ({
  subscribeToReactions: () => ({ unsubscribe: vi.fn() }),
}));

import { ChatArea, type Message } from "../ChatArea";

const baseProps = {
  conversationId: "c1",
  conversationName: "Team",
  isGroup: true,
  onSendMessage: vi.fn(),
  onEditMessage: vi.fn(),
  onDeleteMessage: vi.fn(),
  onTypingChange: vi.fn(),
  currentUserId: "me",
  currentUsername: "hong",
  mentionCandidates: [
    { id: "me", username: "hong", displayName: "Hong" },
    { id: "u1", username: "dara", displayName: "Dara" },
  ],
  senderProfiles: { u1: { displayName: "Dara", avatarUrl: null } },
};

const message = (overrides: Partial<Message>): Message => ({
  id: "m1",
  sender: "other",
  senderId: "u1",
  text: "hello",
  time: "1:00 PM",
  createdAt: "2026-12-19T13:00:00Z",
  ...overrides,
});

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ success: true, data: {} }), { status: 200 })),
    ),
  );
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ChatArea: pins, forward, mentions, seen by", () => {
  it("shows the pinned bar and unpins", () => {
    const onPinMessage = vi.fn();

    render(
      <ChatArea
        {...baseProps}
        onPinMessage={onPinMessage}
        messages={[
          message({ id: "m1", text: "old pin", pinnedAt: "2026-12-19T10:00:00Z" }),
          message({ id: "m2", text: "new pin", pinnedAt: "2026-12-19T11:00:00Z" }),
        ]}
      />,
    );

    const bar = screen.getByRole("button", { name: "Go to pinned message" });
    expect(within(bar).getByText("new pin")).toBeTruthy();
    expect(within(bar).getByText(/1 \/ 2/)).toBeTruthy();

    // Clicking moves to the next pin.
    fireEvent.click(bar);
    expect(within(bar).getByText("old pin")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Unpin message" }));
    expect(onPinMessage).toHaveBeenCalledWith("m1", false);
  });

  it("shows my messages while sending and lets me retry a failed one", () => {
    const onRetryMessage = vi.fn();

    render(
      <ChatArea
        {...baseProps}
        onRetryMessage={onRetryMessage}
        messages={[
          message({ id: "local-a", sender: "me", senderId: "me", text: "on its way", status: "sending" }),
          message({ id: "local-b", sender: "me", senderId: "me", text: "lost", status: "failed" }),
        ]}
      />,
    );

    expect(screen.getByText("on its way")).toBeTruthy();
    expect(screen.getByLabelText("Sending…")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Not sent · Tap to retry" }));
    expect(onRetryMessage).toHaveBeenCalledWith("local-b");
  });

  it("labels forwarded messages", () => {
    render(<ChatArea {...baseProps} messages={[message({ forwarded: true })]} />);
    expect(screen.getByText("Forwarded")).toBeTruthy();
  });

  it("highlights mentions of members only", () => {
    render(
      <ChatArea {...baseProps} messages={[message({ text: "hi @hong and @nobody" })]} />,
    );

    expect(screen.getByText("@hong").tagName).toBe("SPAN");
    expect(screen.getByText("@hong").className).toMatch(/font-semibold/);
    // Not a member: plain, unstyled text.
    expect(screen.getByText("@nobody").className).toBe("");
  });

  it("shows who has seen my latest message", () => {
    render(
      <ChatArea
        {...baseProps}
        messages={[message({ id: "mine", sender: "me", senderId: "me", text: "hey all" })]}
        seenBy={{ messageId: "mine", names: ["Dara"], total: 2 }}
      />,
    );

    expect(screen.getByText("Seen by Dara")).toBeTruthy();
  });

  it("says everyone when all members have seen it", () => {
    render(
      <ChatArea
        {...baseProps}
        messages={[message({ id: "mine", sender: "me", senderId: "me" })]}
        seenBy={{ messageId: "mine", names: ["Dara", "Sok"], total: 2 }}
      />,
    );

    expect(screen.getByText("Seen by everyone")).toBeTruthy();
  });

  it("plays voice messages inline", () => {
    render(
      <ChatArea
        {...baseProps}
        messages={[
          message({
            text: "",
            file: {
              name: "voice-message.webm",
              size: 4000,
              type: "audio/webm",
              url: "https://x/v.webm",
              voiceDurationMs: 3000,
            },
          }),
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: "Play voice message" })).toBeTruthy();
  });

  it("opens the photo viewer through the page", () => {
    const onOpenImage = vi.fn();

    render(
      <ChatArea
        {...baseProps}
        onOpenImage={onOpenImage}
        messages={[message({ text: "", imageUrl: "https://x/a.png" })]}
      />,
    );

    fireEvent.click(screen.getByAltText("Shared image"));
    expect(onOpenImage).toHaveBeenCalledWith("m1");
  });
});

describe("ChatArea: message menu", () => {
  const openMenu = () =>
    fireEvent.click(screen.getAllByRole("button", { name: "Message options" })[0]);

  it("closes on a click outside, on Escape and on scroll", () => {
    const { container } = render(<ChatArea {...baseProps} messages={[message({})]} />);

    openMenu();
    expect(screen.getByRole("button", { name: /Reply/ })).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("button", { name: /Reply/ })).toBeNull();

    openMenu();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("button", { name: /Reply/ })).toBeNull();

    openMenu();
    fireEvent.scroll(container.querySelector("[data-message-list]")!);
    expect(screen.queryByRole("button", { name: /Reply/ })).toBeNull();
  });

  it("stays open when clicking inside it and opens below when there is no room above", () => {
    const rect = (top: number, bottom: number) =>
      ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    const spy = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        return this.hasAttribute("data-message-list") ? rect(0, 800) : rect(60, 90);
      });

    render(<ChatArea {...baseProps} messages={[message({})]} />);
    openMenu();

    const reply = screen.getByRole("button", { name: /Reply/ });
    const menu = reply.parentElement!;
    expect(menu.className).toContain("top-9");

    fireEvent.pointerDown(reply);
    expect(screen.getByRole("button", { name: /Reply/ })).toBeTruthy();
    spy.mockRestore();
  });
});
