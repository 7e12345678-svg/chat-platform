import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NewConversationDialog } from "./NewConversationDialog";

const dara = {
  id: "22222222-2222-4222-8222-222222222222",
  username: "dara",
  displayName: "Dara",
  avatarUrl: null,
};

function mockSearchResponse(data: unknown[]) {
  return vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify({ success: true, data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
}

describe("NewConversationDialog", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", mockSearchResponse([dara]));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders nothing when closed", () => {
    render(
      <NewConversationDialog open={false} onClose={vi.fn()} onSelectUser={vi.fn()} />,
    );

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("searches people and starts a conversation with the chosen user", async () => {
    const onSelectUser = vi.fn(async () => undefined);

    render(
      <NewConversationDialog open onClose={vi.fn()} onSelectUser={onSelectUser} />,
    );

    fireEvent.change(screen.getByLabelText("Search people"), {
      target: { value: "da" },
    });

    const result = await screen.findByText("Dara");

    expect(fetch).toHaveBeenCalledWith(
      "/api/users/search?q=da",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(screen.getByText("@dara")).toBeTruthy();

    fireEvent.click(result);

    await waitFor(() => {
      expect(onSelectUser).toHaveBeenCalledWith(dara);
    });
  });

  it("shows the error returned by onSelectUser", async () => {
    const onSelectUser = vi.fn(async () => "Could not start the conversation");

    render(
      <NewConversationDialog open onClose={vi.fn()} onSelectUser={onSelectUser} />,
    );

    fireEvent.change(screen.getByLabelText("Search people"), {
      target: { value: "da" },
    });

    fireEvent.click(await screen.findByText("Dara"));

    expect(
      await screen.findByText("Could not start the conversation"),
    ).toBeTruthy();
  });

  it("shows an empty state when nobody matches", async () => {
    vi.stubGlobal("fetch", mockSearchResponse([]));

    render(
      <NewConversationDialog open onClose={vi.fn()} onSelectUser={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText("Search people"), {
      target: { value: "zzz" },
    });

    expect(await screen.findByText("No people found.")).toBeTruthy();
  });

  it("closes with Escape", () => {
    const onClose = vi.fn();

    render(
      <NewConversationDialog open onClose={onClose} onSelectUser={vi.fn()} />,
    );

    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("creates a group with a name and the selected people", async () => {
    const sokha = { ...dara, id: "33333333-3333-4333-8333-333333333333", username: "sokha", displayName: "Sokha" };
    vi.stubGlobal("fetch", mockSearchResponse([dara, sokha]));
    const onCreateGroup = vi.fn(async () => undefined);

    render(
      <NewConversationDialog
        open
        onClose={vi.fn()}
        onSelectUser={vi.fn()}
        onCreateGroup={onCreateGroup}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "Group" }));

    const createButton = screen.getByRole("button", { name: /create group/i });
    expect((createButton as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Group name"), {
      target: { value: "  Team  " },
    });
    fireEvent.change(screen.getByLabelText("Search people"), {
      target: { value: "a" },
    });

    fireEvent.click(await screen.findByText("Dara"));
    fireEvent.click(screen.getByText("Sokha"));

    // Clicking a selected person again unselects them.
    fireEvent.click(screen.getByRole("button", { name: "Remove Sokha" }));
    fireEvent.click(screen.getByText("Sokha"));

    fireEvent.click(screen.getByRole("button", { name: "Create group (3)" }));

    await waitFor(() => {
      expect(onCreateGroup).toHaveBeenCalledWith("Team", [dara, sokha]);
    });
  });

  it("adds people to a group and hides existing members", async () => {
    const sokha = { ...dara, id: "33333333-3333-4333-8333-333333333333", username: "sokha", displayName: "Sokha" };
    vi.stubGlobal("fetch", mockSearchResponse([dara, sokha]));
    const onAddMembers = vi.fn(async () => "Failed to add members");

    render(
      <NewConversationDialog
        open
        onClose={vi.fn()}
        initialMode="add-members"
        onAddMembers={onAddMembers}
        excludeUserIds={[dara.id]}
      />,
    );

    expect(screen.queryByRole("tab")).toBeNull();

    fireEvent.change(screen.getByLabelText("Search people"), {
      target: { value: "a" },
    });

    fireEvent.click(await screen.findByText("Sokha"));
    expect(screen.queryByText("Dara")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add (1)" }));

    expect(await screen.findByText("Failed to add members")).toBeTruthy();
    expect(onAddMembers).toHaveBeenCalledWith([sokha]);
  });
});

describe("NewConversationDialog and the AI", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", mockSearchResponse([dara]));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const companion = () => screen.queryByRole("button", { name: /Chat with មិត្ត AI/ });
  const open = (mode?: "direct" | "group" | "add-members", onOpen = vi.fn()) => {
    render(<NewConversationDialog open initialMode={mode} onClose={vi.fn()} onSelectUser={vi.fn()} companion={{ ready: false, onOpen }} />);
    return onOpen;
  };
  const type = (value: string) => fireEvent.change(screen.getByLabelText("Search people"), { target: { value } });

  it("has it on top, before anything is typed", () => {
    const onOpen = open();

    expect(companion()!.textContent).toContain("Coming soon");
    fireEvent.click(companion()!);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("finds it by name, and leaves it out of other searches", async () => {
    open();

    for (const name of ["ai", "មិត្ត", "@mitt"]) {
      type(name);
      expect(companion(), name).toBeTruthy();
    }

    type("dara");
    expect(companion()).toBeNull();
    await screen.findByText("Dara");
  });

  it("can't be put in a group", () => {
    open("group");
    expect(companion()).toBeNull();
    cleanup();
    open("add-members");
    expect(companion()).toBeNull();
  });
});

