import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clearDrafts, saveDraft } from "@/lib/chat/drafts";

import { ConversationList } from "../ConversationList";

const empty = { mutedUntil: null, archivedAt: null, pinnedAt: null, folderId: null };
const FOLDER = "33333333-3333-4333-8333-333333333333";

const conversations = [
  { id: "a", name: "Alice", fallback: "A", updatedAt: "2026-12-20T10:00:00Z" },
  { id: "b", name: "Bob", fallback: "B", updatedAt: "2026-12-20T09:00:00Z" },
  { id: "c", name: "Chea", fallback: "C", updatedAt: "2026-12-20T08:00:00Z" },
  { id: "d", name: "Dara", fallback: "D", updatedAt: "2026-12-20T07:00:00Z" },
];

function renderList(onUpdateSettings = vi.fn()) {
  render(
    <ConversationList
      conversations={conversations}
      selectedConversationId=""
      onSelectConversation={() => undefined}
      unreadCounts={{ b: 2 }}
      lastMessagePreviewByConversation={{}}
      lastMessageTimeByConversation={{}}
      folders={[{ id: FOLDER, name: "Work", position: 0 }]}
      settingsByConversation={{
        a: empty,
        b: { ...empty, mutedUntil: "2999-01-01T00:00:00Z" },
        c: { ...empty, pinnedAt: "2026-12-01T00:00:00Z", folderId: FOLDER },
        d: { ...empty, archivedAt: "2026-12-02T00:00:00Z" },
      }}
      onUpdateSettings={onUpdateSettings}
    />,
  );
  return onUpdateSettings;
}

const names = () =>
  screen
    .getAllByRole("button")
    .map((button) => button.textContent ?? "")
    .filter((text) => /Alice|Bob|Chea|Dara/.test(text))
    .map((text) => text.match(/Alice|Bob|Chea|Dara/)![0]);

afterEach(cleanup);

describe("ConversationList organization", () => {
  it("puts pinned chats first and hides archived ones", () => {
    renderList();
    expect(names()).toEqual(["Chea", "Alice", "Bob"]);
    expect(screen.getByLabelText("Muted")).toBeTruthy();
  });

  it("filters by tab: unread, folder, archived", () => {
    renderList();

    fireEvent.click(screen.getByRole("tab", { name: /Unread/ }));
    expect(names()).toEqual(["Bob"]);

    fireEvent.click(screen.getByRole("tab", { name: "Work" }));
    expect(names()).toEqual(["Chea"]);

    fireEvent.click(screen.getByRole("tab", { name: /Archived/ }));
    expect(names()).toEqual(["Dara"]);
  });

  it("changes settings from the chat menu", () => {
    const onUpdate = renderList();

    fireEvent.click(screen.getAllByRole("button", { name: "Chat options" })[1]);
    const menu = screen.getByRole("menu");
    fireEvent.click(within(menu).getByText(/Archive/));
    expect(onUpdate).toHaveBeenCalledWith("a", { archived: true });

    fireEvent.click(screen.getAllByRole("button", { name: "Chat options" })[1]);
    fireEvent.click(within(screen.getByRole("menu")).getByText(/Mute notifications/));
    fireEvent.click(within(screen.getByRole("menu")).getByText("For 8 hours"));
    expect(onUpdate).toHaveBeenLastCalledWith("a", { muteMinutes: 480 });
  });
});

describe("ConversationList on a phone", () => {
  it("has no right border along the screen edge, only beside a chat on wider screens", () => {
    renderList();
    const classes = document.body.querySelector("section")!.className.split(/\s+/);

    expect(classes).not.toContain("border-r");
    expect(classes).toContain("md:border-r");
  });
});

describe("ConversationList while the chats load", () => {
  it("shows where they will be, and says so to screen readers", () => {
    render(
      <ConversationList
        conversations={[]}
        isLoading
        selectedConversationId=""
        onSelectConversation={() => undefined}
        unreadCounts={{}}
        lastMessagePreviewByConversation={{}}
        lastMessageTimeByConversation={{}}
      />,
    );

    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Loading conversations...");
    expect(status.querySelectorAll("li").length).toBeGreaterThan(5);
    expect(screen.queryByText("No conversations yet")).toBeNull();
  });
});

describe("ConversationList without chats", () => {
  const renderEmpty = (extra: Partial<React.ComponentProps<typeof ConversationList>> = {}) =>
    render(
      <ConversationList
        conversations={[]}
        selectedConversationId=""
        onSelectConversation={() => undefined}
        unreadCounts={{}}
        lastMessagePreviewByConversation={{}}
        lastMessageTimeByConversation={{}}
        onFindFriends={() => undefined}
        {...extra}
      />,
    );
  const companion = () => screen.queryByRole("button", { name: /Chat with មិត្ត AI/ });

  it("offers the AI next to finding friends", () => {
    const onOpen = vi.fn();
    renderEmpty({ companion: { ready: true, onOpen } });

    expect(screen.getByRole("button", { name: "Find friends" })).toBeTruthy();
    expect(companion()!.textContent).not.toContain("Coming soon");
    fireEvent.click(companion()!);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("says when the AI can't answer yet", () => {
    renderEmpty({ companion: { ready: false, onOpen: vi.fn() } });
    expect(companion()!.textContent).toContain("Coming soon");
  });

  it("doesn't offer it as a search result, or before the chats are loaded", () => {
    const { unmount } = renderEmpty({ companion: { ready: true, onOpen: vi.fn() } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dara" } });
    expect(companion()).toBeNull();
    unmount();

    renderEmpty({ companion: { ready: true, onOpen: vi.fn() }, isLoading: true });
    expect(companion()).toBeNull();
  });
});

describe("ConversationList: drafts", () => {
  afterEach(clearDrafts);

  const list = (props: Partial<React.ComponentProps<typeof ConversationList>> = {}) => (
    <ConversationList
      conversations={conversations}
      selectedConversationId=""
      onSelectConversation={() => undefined}
      unreadCounts={{}}
      lastMessagePreviewByConversation={{ a: "last message" }}
      lastMessageTimeByConversation={{}}
      {...props}
    />
  );

  it("shows unsent text instead of the last message", () => {
    saveDraft("a", "see you at");
    render(list());

    expect(screen.getByText("Draft:")).toBeTruthy();
    expect(screen.getByText(/see you at/)).toBeTruthy();
    expect(screen.queryByText("last message")).toBeNull();
  });

  it("shows for the chat I just left on a phone (still selected, not on screen)", () => {
    saveDraft("a", "see you at");
    render(list({ selectedConversationId: "a", isChatOnScreen: false }));

    expect(screen.getByText("Draft:")).toBeTruthy();
  });

  it("not for the open chat, a chat with unread messages, or while someone types", () => {
    saveDraft("a", "see you at");
    const { rerender } = render(list({ selectedConversationId: "a" }));
    expect(screen.getByText("last message")).toBeTruthy();

    rerender(list({ unreadCounts: { a: 1 } }));
    expect(screen.getByText("last message")).toBeTruthy();

    rerender(list({ conversations: [{ ...conversations[0], typing: true }] }));
    expect(screen.queryByText("Draft:")).toBeNull();
    expect(screen.getByText("typing...")).toBeTruthy();
  });
});
