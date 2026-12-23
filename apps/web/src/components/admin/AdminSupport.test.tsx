import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => {
  const router = { replace: vi.fn() };
  return { useRouter: () => router };
});

import AdminSupport from "./AdminSupport";

const request = {
  id: "r1", topic: "bug", message: "It broke", status: "open", reply: null, createdAt: "2026-12-23T08:00:00Z",
  repliedAt: null, user: { name: "Dara", username: "dara" }, userAgent: "Safari",
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AdminSupport", () => {
  it("answers a message, which then leaves the list", async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
      new Response(JSON.stringify({ success: true, data: init?.method === "POST" ? request : [request] })),
    );
    vi.stubGlobal("fetch", fetch);
    render(<AdminSupport />);

    expect(await screen.findByText("It broke")).toBeTruthy();
    await userEvent.type(screen.getByRole("textbox", { name: "Your answer" }), "Fixed");
    await userEvent.click(screen.getByRole("button", { name: "Send answer" }));

    await waitFor(() => expect(screen.queryByText("It broke")).toBeNull());
    expect(fetch.mock.calls.at(-1)![0]).toBe("/api/admin/support/r1");
    expect(JSON.parse(String(fetch.mock.calls.at(-1)![1]!.body))).toEqual({ action: "reply", reply: "Fixed" });
  });

  it("shows nothing to anyone else", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ success: false, message: "Admins only" }), { status: 403 }));
    render(<AdminSupport />);
    expect(await screen.findByRole("heading", { name: "Admins only" })).toBeTruthy();
  });
});
