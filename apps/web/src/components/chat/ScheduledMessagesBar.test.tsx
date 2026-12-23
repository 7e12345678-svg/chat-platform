import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { ScheduledMessagesBar } from "./ScheduledMessagesBar";

const items = [
  { id: "a", text: "Good morning!", sendAt: "2026-12-23T02:00:00.000Z", createdAt: "2026-12-22T10:00:00.000Z" },
  { id: "b", text: "Don't forget the cake", sendAt: "2026-12-24T11:00:00.000Z", createdAt: "2026-12-22T10:00:00.000Z" },
];

afterEach(() => {
  cleanup();
});

describe("ScheduledMessagesBar", () => {
  it("shows nothing when no message is waiting", () => {
    const { container } = render(<ScheduledMessagesBar items={[]} onSendNow={vi.fn()} onCancel={vi.fn()} />);

    expect(container.innerHTML).toBe("");
  });

  it("folds to a count, and opens to the list", () => {
    render(<ScheduledMessagesBar items={items} onSendNow={vi.fn()} onCancel={vi.fn()} />);

    const toggle = screen.getByRole("button", { name: /2 scheduled messages/ });
    expect(toggle.textContent).toContain("Next:");
    expect(screen.queryByText("Good morning!")).toBeNull();

    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("list", { name: "Scheduled messages" }).textContent).toContain("Don't forget the cake");
    expect(screen.getAllByRole("button", { name: "Send now" })).toHaveLength(2);
  });

  it("sends one now or cancels it", async () => {
    const onSendNow = vi.fn(async () => null);
    const onCancel = vi.fn(async () => null);
    render(<ScheduledMessagesBar items={items} onSendNow={onSendNow} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /scheduled messages/ }));

    fireEvent.click(screen.getAllByRole("button", { name: "Send now" })[0]);
    await waitFor(() => expect(onSendNow).toHaveBeenCalledWith("a"));

    await waitFor(() => expect(screen.getAllByRole("button", { name: "Cancel" })[1].hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[1]);
    await waitFor(() => expect(onCancel).toHaveBeenCalledWith("b"));
  });

  it("shows what went wrong", async () => {
    render(
      <ScheduledMessagesBar
        items={items.slice(0, 1)}
        onSendNow={vi.fn(async () => "You can't message this person.")}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /1 scheduled message/ }));

    fireEvent.click(screen.getByRole("button", { name: "Send now" }));

    expect((await screen.findByRole("alert")).textContent).toBe("You can't message this person.");
  });
});
