import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { COMPANION_AVATAR, COMPANION_ID, COMPANION_NAME } from "@/lib/companion/shared";

import { RightPanel, type RightPanelConversation } from "../RightPanel";

const directConversation: RightPanelConversation = {
  name: "Sopheak",
  fallback: "S",
  kind: "direct",
  otherUser: {
    id: "11111111-1111-4111-8111-111111111111",
    username: "sopheak",
    displayName: "Sopheak",
    avatarUrl: null,
  },
};

function getMembersSection() {
  const heading = screen.getByRole("heading", { name: /members/i });
  const section = heading.closest("section");
  expect(section).not.toBeNull();
  return within(section!);
}

describe("RightPanel", () => {
  afterEach(cleanup);

  it("shows an empty state when no conversation is selected", () => {
    render(<RightPanel conversation={null} />);

    expect(
      screen.getByText("Select a conversation to see its details."),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /members/i })).toBeNull();
  });

  it("does not show temporary presence test controls", () => {
    render(
      <RightPanel
        conversation={directConversation}
        presence={{ status: "online" }}
      />,
    );

    expect(screen.queryByRole("button", { name: /online/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /offline/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /last seen/i })).toBeNull();
  });

  it("shows the other user's real name and username", () => {
    render(<RightPanel conversation={directConversation} />);

    expect(screen.getByRole("heading", { name: "Sopheak" })).toBeTruthy();
    expect(screen.getByText("@sopheak")).toBeTruthy();
  });

  it("shows the current user as online when current user presence is online", () => {
    render(
      <RightPanel
        conversation={directConversation}
        presence={{ status: "online" }}
        currentUserPresence={{ status: "online" }}
      />,
    );

    const members = getMembersSection();

    expect(members.getByText("You")).toBeTruthy();
    expect(members.getAllByText("Online")).toHaveLength(2);
    expect(members.queryByText("Offline")).toBeNull();
  });

  it("shows last seen text when the other user is offline", () => {
    render(
      <RightPanel
        conversation={directConversation}
        presence={{ status: "offline" }}
        lastSeenText="Last seen 5m ago"
      />,
    );

    const members = getMembersSection();

    expect(members.getByText("Last seen 5m ago")).toBeTruthy();
    expect(members.getByText("Offline")).toBeTruthy();
  });

  it("shows a loading state until group members arrive (no fake members)", () => {
    render(
      <RightPanel
        conversation={{ name: "Team", fallback: "T", kind: "group" }}
      />,
    );

    expect(screen.getByRole("heading", { name: "Team" })).toBeTruthy();
    expect(screen.getByText("Loading members…")).toBeTruthy();
    expect(screen.queryByText("Y")).toBeNull();
  });
});

describe("RightPanel (group)", () => {
  afterEach(cleanup);

  const owner = {
    id: "11111111-1111-4111-8111-111111111111",
    username: "owner",
    displayName: "Owner",
    avatarUrl: null,
  };
  const dara = {
    id: "22222222-2222-4222-8222-222222222222",
    username: "dara",
    displayName: "Dara",
    avatarUrl: null,
  };

  const members = [
    { user: owner, role: "owner" as const, joinedAt: "2026-12-01" },
    { user: dara, role: "member" as const, joinedAt: "2026-12-02" },
  ];

  const group = { name: "Team", fallback: "T", kind: "group" as const, memberCount: 2 };

  const getUserStatus = (user: { id: string }) =>
    user.id === dara.id
      ? { online: true, text: "Online" }
      : { online: false, text: "Offline" };

  it("lists members with owner badge and online count", () => {
    render(
      <RightPanel
        conversation={group}
        currentUser={owner}
        members={members}
        getUserStatus={getUserStatus}
      />,
    );

    expect(screen.getByText("2 members · 1 online")).toBeTruthy();
    expect(screen.getByText("Owner", { selector: "span" })).toBeTruthy();
    expect(screen.getByText("(you)")).toBeTruthy();
  });

  it("lets the owner remove a member after confirming", async () => {
    const onRemoveMember = vi.fn(async () => undefined);

    render(
      <RightPanel
        conversation={group}
        currentUser={owner}
        members={members}
        getUserStatus={getUserStatus}
        onRemoveMember={onRemoveMember}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove Dara" }));
    expect(onRemoveMember).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(onRemoveMember).toHaveBeenCalledWith(dara.id);
    });
  });

  it("does not show remove buttons to regular members", () => {
    render(
      <RightPanel
        conversation={group}
        currentUser={dara}
        members={members}
        onRemoveMember={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("renames the group", async () => {
    const onRenameGroup = vi.fn(async () => undefined);

    render(
      <RightPanel
        conversation={group}
        currentUser={dara}
        members={members}
        onRenameGroup={onRenameGroup}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename group" }));
    fireEvent.change(screen.getByLabelText("Group name"), {
      target: { value: " New name " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onRenameGroup).toHaveBeenCalledWith("New name");
    });
  });

  it("leaves the group after confirming and shows errors", async () => {
    const onLeaveGroup = vi.fn(async () => "Failed to update members");

    render(
      <RightPanel
        conversation={group}
        currentUser={dara}
        members={members}
        onLeaveGroup={onLeaveGroup}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Leave group" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));

    expect(await screen.findByText("Failed to update members")).toBeTruthy();
    expect(onLeaveGroup).toHaveBeenCalledTimes(1);
  });
});

describe("RightPanel friend + block actions", () => {
  afterEach(cleanup);

  it("adds a friend", async () => {
    const onFriendAction = vi.fn(() => Promise.resolve());

    render(
      <RightPanel
        conversation={directConversation}
        relationship={{ kind: "none" }}
        onFriendAction={onFriendAction}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add friend" }));

    await waitFor(() => expect(onFriendAction).toHaveBeenCalledWith("add"));
  });

  it("asks before blocking", async () => {
    const onFriendAction = vi.fn(() => Promise.resolve());

    render(
      <RightPanel
        conversation={directConversation}
        relationship={{ kind: "friend", requestId: "r1" }}
        onFriendAction={onFriendAction}
      />,
    );

    expect(screen.getByText("Friends")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Block Sopheak" }));
    expect(onFriendAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Block" }));

    await waitFor(() => expect(onFriendAction).toHaveBeenCalledWith("block"));
  });

  it("offers unblock for a blocked person", () => {
    render(
      <RightPanel
        conversation={directConversation}
        relationship={{ kind: "blocked" }}
        onFriendAction={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Unblock" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add friend" })).toBeNull();
  });
});

describe("RightPanel shared media", () => {
  afterEach(cleanup);

  const media = {
    photos: [{ id: "p1", url: "https://x/a.png" }],
    files: [
      { id: "f1", name: "voice-message.webm", size: 100, type: "audio/webm", url: "u", voiceDurationMs: 4000 },
      { id: "f2", name: "report.pdf", size: 2048, type: "application/pdf", url: "u2" },
    ],
  };

  it("opens a photo in the viewer", () => {
    const onOpenImage = vi.fn();

    render(<RightPanel conversation={directConversation} media={media} onOpenImage={onOpenImage} />);

    fireEvent.click(screen.getByRole("button", { name: "Open photo" }));
    expect(onOpenImage).toHaveBeenCalledWith("p1");
  });

  it("lists files and voice messages", () => {
    render(<RightPanel conversation={directConversation} media={media} />);

    fireEvent.click(screen.getByRole("tab", { name: "Files (2)" }));

    expect(screen.getByText("Voice message")).toBeTruthy();
    expect(screen.getByText("0:04")).toBeTruthy();
    expect(screen.getByText("report.pdf")).toBeTruthy();
  });
});

describe("RightPanel of the AI", () => {
  afterEach(cleanup);

  const renderCompanion = () =>
    render(
      <RightPanel
        conversation={{
          name: COMPANION_NAME,
          fallback: "ម",
          kind: "direct",
          otherUser: { id: COMPANION_ID, username: "mitt_ai", displayName: COMPANION_NAME, avatarUrl: COMPANION_AVATAR },
        }}
        presence={{ status: "offline" }}
        currentUserPresence={{ status: "online" }}
        relationship={{ kind: "none" }}
        onFriendAction={vi.fn(async () => undefined)}
        onReportUser={vi.fn()}
        storyPrefs={{ muted: false, hidden: false }}
        onStoryPref={vi.fn()}
        media={{ photos: [], files: [] }}
      />,
    );

  it("says what it is instead of when it was online", () => {
    renderCompanion();

    expect(screen.getByText("AI · not a person")).toBeTruthy();
    expect(screen.getByText(/Claude/)).toBeTruthy();
    expect(screen.queryByText("Offline")).toBeNull();
    expect(screen.queryByRole("heading", { name: /members/i })).toBeNull();
    // It takes no photos or files, so there are never any.
    expect(screen.queryByText(/Photos|Files/)).toBeNull();
  });

  it("can be blocked and reported, but not befriended", () => {
    renderCompanion();

    expect(screen.getByRole("button", { name: /^Block/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Report/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add friend" })).toBeNull();
    expect(screen.queryByText("Mute their stories")).toBeNull();
  });
});

describe("RightPanel: theme", () => {
  afterEach(cleanup);

  it("opens the chat's theme picker, in 1:1 chats and groups", () => {
    const onOpenTheme = vi.fn();

    render(<RightPanel conversation={directConversation} onOpenTheme={onOpenTheme} />);
    fireEvent.click(screen.getByRole("button", { name: "Theme" }));
    expect(onOpenTheme).toHaveBeenCalledTimes(1);
    cleanup();

    render(
      <RightPanel
        conversation={{ name: "Team", fallback: "T", kind: "group", otherUser: null, memberCount: 3 }}
        onOpenTheme={onOpenTheme}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Theme" }));
    expect(onOpenTheme).toHaveBeenCalledTimes(2);
  });

  it("has no theme row where themes can't be changed", () => {
    render(<RightPanel conversation={directConversation} />);
    expect(screen.queryByRole("button", { name: "Theme" })).toBeNull();
  });
});

describe("RightPanel: group invite link", () => {
  afterEach(cleanup);

  it("opens the invite link from a group's info", () => {
    const onOpenInviteLink = vi.fn();
    render(
      <RightPanel
        conversation={{ name: "Team", fallback: "T", kind: "group", otherUser: null, memberCount: 3 }}
        onOpenInviteLink={onOpenInviteLink}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Invite link" }));
    expect(onOpenInviteLink).toHaveBeenCalled();
  });

  it("has no invite link in a one-to-one chat", () => {
    render(<RightPanel conversation={directConversation} onOpenInviteLink={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Invite link" })).toBeNull();
  });
});

describe("RightPanel: auto-translate", () => {
  afterEach(cleanup);

  const group: RightPanelConversation = { name: "Team", fallback: "T", kind: "group", otherUser: null, memberCount: 3 };
  const toggle = () => screen.getByRole("checkbox", { name: "Auto-translate" }) as HTMLInputElement;

  it("turns it on into the app's language, in 1:1 chats and groups", async () => {
    const onChange = vi.fn(async () => null);

    render(<RightPanel conversation={directConversation} autoTranslate={{ setting: null, onChange }} />);
    expect(toggle().checked).toBe(false);
    expect(screen.queryByRole("combobox", { name: "To" })).toBeNull();

    fireEvent.click(toggle());
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ from: null, to: "en" }));
    cleanup();

    render(<RightPanel conversation={group} autoTranslate={{ setting: null, onChange }} />);
    expect(toggle()).toBeTruthy();
  });

  it("shows the languages while it is on, and changes them", async () => {
    const onChange = vi.fn(async () => null);
    render(<RightPanel conversation={directConversation} autoTranslate={{ setting: { from: null, to: "km" }, onChange }} />);

    expect(toggle().checked).toBe(true);
    const from = screen.getByRole("combobox", { name: "From" }) as HTMLSelectElement;
    const to = screen.getByRole("combobox", { name: "To" }) as HTMLSelectElement;
    expect(from.value).toBe("");
    expect(to.value).toBe("km");
    // "From" never offers the language it translates into.
    expect(Array.from(from.options).map((option) => option.textContent)).toEqual([
      "Any language",
      "English",
      "Français",
      "Español",
      "Português (Brasil)",
    ]);
    expect(Array.from(to.options).map((option) => option.textContent)).toEqual(["ខ្មែរ", "English", "Français", "Español", "Português (Brasil)"]);
    expect(screen.getByText("Messages from others show in ខ្មែរ. Only you see this.")).toBeTruthy();

    fireEvent.change(from, { target: { value: "fr" } });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ from: "fr", to: "km" }));

    fireEvent.change(to, { target: { value: "es" } });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ from: null, to: "es" }));
  });

  it("lets go of 'from' when 'to' becomes the same language", async () => {
    const onChange = vi.fn(async () => null);
    render(<RightPanel conversation={group} autoTranslate={{ setting: { from: "fr", to: "km" }, onChange }} />);

    fireEvent.change(screen.getByRole("combobox", { name: "To" }), { target: { value: "fr" } });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ from: null, to: "fr" }));
  });

  it("turns it off", async () => {
    const onChange = vi.fn(async () => null);
    render(<RightPanel conversation={directConversation} autoTranslate={{ setting: { from: null, to: "fr" }, onChange }} />);

    fireEvent.click(toggle());

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
  });

  it("says why it couldn't be changed", async () => {
    const onChange = vi.fn(async () => "Auto-translate isn't ready yet. Please try again later.");
    render(<RightPanel conversation={directConversation} autoTranslate={{ setting: null, onChange }} />);

    fireEvent.click(toggle());

    expect((await screen.findByRole("alert")).textContent).toBe("Auto-translate isn't ready yet. Please try again later.");
  });

  it("isn't there where it isn't offered (no Claude key, or the AI chat)", () => {
    render(<RightPanel conversation={directConversation} />);

    expect(screen.queryByRole("checkbox", { name: "Auto-translate" })).toBeNull();
  });
});
