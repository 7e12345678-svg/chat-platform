import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { ScheduleDialog } from "./ScheduleDialog";

const NOW = new Date(2026, 11, 22, 10, 0, 0);

function open(onSchedule = vi.fn<(at: Date) => Promise<string | null>>(async () => null), onClose = vi.fn()) {
  render(<ScheduleDialog open text="Happy birthday! 🎂" onClose={onClose} onSchedule={onSchedule} />);
  return { onSchedule, onClose };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ScheduleDialog", () => {
  it("shows the message and starts an hour ahead, on a 5-minute mark", () => {
    open();

    expect(screen.getByText("Happy birthday! 🎂")).toBeTruthy();
    expect((screen.getByLabelText("Send on") as HTMLInputElement).value).toBe("2026-12-22T11:00");
    expect(screen.getByRole("button", { name: "In 1 hour" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("schedules at a quick time", async () => {
    const { onSchedule, onClose } = open();

    fireEvent.click(screen.getByRole("button", { name: "Tomorrow at 9 AM" }));
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSchedule).toHaveBeenCalledWith(new Date(2026, 11, 23, 9, 0, 0));
  });

  it("schedules at a time picked by hand", async () => {
    const { onSchedule } = open();

    fireEvent.change(screen.getByLabelText("Send on"), { target: { value: "2026-12-24T18:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));

    await waitFor(() => expect(onSchedule).toHaveBeenCalledWith(new Date(2026, 11, 24, 18, 30, 0)));
  });

  it("won't take a time that has passed", () => {
    const { onSchedule } = open();

    fireEvent.change(screen.getByLabelText("Send on"), { target: { value: "2026-12-22T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));

    expect(screen.getByRole("alert").textContent).toBe("Pick a time at least 1 minute from now");
    expect(onSchedule).not.toHaveBeenCalled();
  });

  it("stays open with the server's answer when it fails", async () => {
    const { onClose } = open(vi.fn(async () => "You have too many scheduled messages in this chat"));

    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));

    expect((await screen.findByRole("alert")).textContent).toBe("You have too many scheduled messages in this chat");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes with Escape", () => {
    const { onClose } = open();

    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalled();
  });
});
