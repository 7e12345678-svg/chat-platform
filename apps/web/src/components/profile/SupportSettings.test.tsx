import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SupportSettings } from "./SupportSettings";

const mine = { id: "r1", topic: "bug", message: "It broke", status: "answered", reply: "Fixed, thank you", createdAt: "2026-12-23T08:00:00Z", repliedAt: "2026-12-23T09:00:00Z" };

function server(list: () => Response, send: () => Response = () => list()) {
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "POST" ? send() : list()));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
const bad = (message: string) => new Response(JSON.stringify({ success: false, message }), { status: 500 });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SupportSettings", () => {
  it("asks the server nothing until it is opened", async () => {
    const fetch = server(() => ok([]));
    render(<SupportSettings />);
    expect(fetch).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: /Help & support/ }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByText("I don't get notifications")).toBeTruthy();
  });

  it("shows the answers I got", async () => {
    server(() => ok([mine]));
    render(<SupportSettings open />);

    expect(await screen.findByText("Fixed, thank you")).toBeTruthy();
    expect(screen.getByText("Answered")).toBeTruthy();
  });

  it("sends a message and shows it below", async () => {
    const fetch = server(() => ok([]), () => ok({ ...mine, status: "open", reply: null, message: "The call has no sound" }));
    render(<SupportSettings open />);
    const send = screen.getByRole<HTMLButtonElement>("button", { name: "Send" });
    expect(send.disabled).toBe(true);

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "What is it about?" }), "Something doesn't work");
    await userEvent.type(screen.getByRole("textbox", { name: "Your message" }), "The call has no sound");
    await userEvent.click(send);

    expect((await screen.findByRole("status")).textContent).toMatch(/Sent/);
    expect(JSON.parse(String(fetch.mock.calls.at(-1)![1]!.body))).toEqual({ topic: "bug", message: "The call has no sound" });
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your message" }).value).toBe("");
    expect(screen.getByText("The call has no sound")).toBeTruthy();
  });

  it("keeps what I wrote when it couldn't be sent", async () => {
    server(() => ok([]), () => bad("Could not send your message"));
    render(<SupportSettings open />);

    await userEvent.type(screen.getByRole("textbox", { name: "Your message" }), "Hello");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Could not send your message"));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your message" }).value).toBe("Hello");
  });
});
