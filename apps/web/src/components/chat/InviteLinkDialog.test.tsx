import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InviteLinkDialog } from "./InviteLinkDialog";

vi.mock("qrcode", () => ({
  toString: vi.fn(async (text: string) => `<svg data-text="${text}"></svg>`),
}));

const CODE = "Ab3_-Ab3_-Ab3_-x";
const NEW_CODE = "Zz9_-Zz9_-Zz9_-y";
const link = (code: string) => `${window.location.origin}/?join=${code}`;

/** The invite API: answers by method. */
function api(answers: Partial<Record<"GET" | "POST" | "DELETE", { status?: number; data?: unknown }>>) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const answer = answers[(init?.method ?? "GET") as "GET" | "POST" | "DELETE"] ?? { status: 500 };
    return new Response(JSON.stringify({ success: (answer.status ?? 200) < 400, data: answer.data }), { status: answer.status ?? 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const open = () => render(<InviteLinkDialog conversationId="team" groupName="Weekend trip" onClose={vi.fn()} />);

beforeEach(() => {
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("InviteLinkDialog", () => {
  it("lets the owner make a link, shown with its QR code", async () => {
    const fetchMock = api({ GET: { data: { code: null, canManage: true } }, POST: { status: 201, data: { code: CODE, canManage: true } } });
    open();

    fireEvent.click(await screen.findByRole("button", { name: "Create invite link" }));

    expect(await screen.findByDisplayValue(link(CODE))).toBeTruthy();
    const qr = await screen.findByRole("img", { name: "QR code for the invite link" });
    expect(decodeURIComponent(qr.getAttribute("src") ?? "")).toContain(link(CODE));
    expect(fetchMock).toHaveBeenCalledWith("/api/conversations/team/invite", { method: "POST", cache: "no-store" });
  });

  it("copies the link", async () => {
    api({ GET: { data: { code: CODE, canManage: false } } });
    open();

    fireEvent.click(await screen.findByRole("button", { name: "Copy link" }));

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(link(CODE)));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("shows members the link, but only the owner can replace or turn it off", async () => {
    api({ GET: { data: { code: CODE, canManage: false } } });
    open();

    expect(await screen.findByDisplayValue(link(CODE))).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New link" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Turn off link" })).toBeNull();
  });

  it("tells members when there is no link yet", async () => {
    api({ GET: { data: { code: null, canManage: false } } });
    open();

    expect(await screen.findByText("The group owner hasn't made an invite link.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create invite link" })).toBeNull();
  });

  it("replaces the link with a new one, and turns it off", async () => {
    const fetchMock = api({
      GET: { data: { code: CODE, canManage: true } },
      POST: { status: 201, data: { code: NEW_CODE, canManage: true } },
      DELETE: { data: { code: null, canManage: true } },
    });
    open();

    fireEvent.click(await screen.findByRole("button", { name: "New link" }));
    expect(await screen.findByDisplayValue(link(NEW_CODE))).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Turn off link" }));
    expect(await screen.findByRole("button", { name: "Create invite link" })).toBeTruthy();
    expect(screen.queryByDisplayValue(link(NEW_CODE))).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/conversations/team/invite", { method: "DELETE", cache: "no-store" });
  });

  it("says when the link can't be loaded", async () => {
    api({ GET: { status: 500 } });
    open();

    expect((await screen.findByRole("alert")).textContent).toBe("Could not load the invite link");
  });
});
