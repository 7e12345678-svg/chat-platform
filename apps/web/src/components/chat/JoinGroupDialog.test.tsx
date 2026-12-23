import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { JoinGroupDialog } from "./JoinGroupDialog";

const CODE = "Ab3_-Ab3_-Ab3_-x";

function api(answers: Partial<Record<"GET" | "POST", { status?: number; data?: unknown }>>) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const answer = answers[(init?.method ?? "GET") as "GET" | "POST"] ?? { status: 500 };
    return new Response(JSON.stringify({ data: answer.data }), { status: answer.status ?? 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("JoinGroupDialog", () => {
  it("shows the group and joins it", async () => {
    const fetchMock = api({
      GET: { data: { conversationId: "team", name: "Weekend trip", memberCount: 3, isMember: false } },
      POST: { data: { conversationId: "team", joined: true } },
    });
    const onOpenChat = vi.fn();
    render(<JoinGroupDialog code={CODE} onClose={vi.fn()} onOpenChat={onOpenChat} />);

    expect(await screen.findByText("Weekend trip")).toBeTruthy();
    expect(screen.getByText("3 members")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Join group" }));

    await vi.waitFor(() => expect(onOpenChat).toHaveBeenCalledWith("team"));
    expect(fetchMock).toHaveBeenCalledWith(`/api/invites/${CODE}`, { method: "POST", cache: "no-store" });
  });

  it("just opens the chat when I'm already in the group", async () => {
    const fetchMock = api({ GET: { data: { conversationId: "team", name: "Weekend trip", memberCount: 3, isMember: true } } });
    const onOpenChat = vi.fn();
    render(<JoinGroupDialog code={CODE} onClose={vi.fn()} onOpenChat={onOpenChat} />);

    fireEvent.click(await screen.findByRole("button", { name: "Open chat" }));

    expect(onOpenChat).toHaveBeenCalledWith("team");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("explains a link that no longer works", async () => {
    api({ GET: { status: 404 } });
    render(<JoinGroupDialog code={CODE} onClose={vi.fn()} onOpenChat={vi.fn()} />);

    expect((await screen.findByRole("alert")).textContent).toBe("This invite link doesn't work anymore. Ask for a new one.");
    expect(screen.queryByRole("button", { name: "Join group" })).toBeNull();
  });

  it("explains a full group", async () => {
    api({ GET: { data: { conversationId: "team", name: "Weekend trip", memberCount: 50, isMember: false } }, POST: { status: 409 } });
    const onOpenChat = vi.fn();
    render(<JoinGroupDialog code={CODE} onClose={vi.fn()} onOpenChat={onOpenChat} />);

    fireEvent.click(await screen.findByRole("button", { name: "Join group" }));

    expect((await screen.findByRole("alert")).textContent).toBe("This group is full.");
    expect(onOpenChat).not.toHaveBeenCalled();
  });
});
