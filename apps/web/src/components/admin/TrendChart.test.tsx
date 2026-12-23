import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TrendChart } from "./TrendChart";

const points = [
  { day: "2026-12-19", value: 0 },
  { day: "2026-12-20", value: 4 },
  { day: "2026-12-21", value: 8 },
  { day: "2026-12-22", value: 1 },
  { day: "2026-12-23", value: 2 },
];

const show = () =>
  render(<TrendChart label="Messages per day" points={points} describe={(value) => `${value} messages`} />);
const chart = () => screen.getByRole("slider", { name: "Messages per day" });

beforeEach(() => {
  // 200 px wide: a day every 50 px.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 100, width: 200 } as DOMRect);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("TrendChart", () => {
  it("draws the days from left to right on a round scale from 0", () => {
    const { container } = show();

    for (const tick of ["0", "2", "4", "6", "8"]) expect(screen.getByText(tick)).toBeInTheDocument();
    const line = container.querySelector("path[fill='none']")!.getAttribute("d");
    // In percent of the chart; 0 is the bottom, 8 the top.
    expect(line).toBe("M0,100 L25,50 L50,0 L75,87.5 L100,75");

    expect(screen.getByText("Dec 19")).toBeInTheDocument();
    expect(screen.getByText("Today")).toBeInTheDocument();
  });

  it("shows the day nearest to the mouse", () => {
    show();
    expect(screen.queryByText("8 messages")).not.toBeInTheDocument();

    fireEvent.pointerMove(chart(), { clientX: 210, pointerType: "mouse" });
    expect(screen.getByText("8 messages")).toBeInTheDocument();
    expect(screen.getByText("Mon, Dec 21")).toBeInTheDocument();

    fireEvent.pointerLeave(chart(), { pointerType: "mouse" });
    expect(screen.queryByText("8 messages")).not.toBeInTheDocument();
  });

  it("keeps the day a finger tapped until it taps elsewhere", () => {
    show();
    fireEvent.pointerDown(chart(), { clientX: 104, pointerType: "touch" });
    fireEvent.pointerLeave(chart(), { pointerType: "touch" });
    expect(screen.getByText("0 messages")).toBeInTheDocument();

    fireEvent.blur(chart());
    expect(screen.queryByText("0 messages")).not.toBeInTheDocument();
  });

  it("forgets the day when the finger was only scrolling past", () => {
    show();
    fireEvent.pointerDown(chart(), { clientX: 104, pointerType: "touch" });
    fireEvent.pointerCancel(chart(), { pointerType: "touch" });
    expect(screen.queryByText("0 messages")).not.toBeInTheDocument();
  });

  it("reads out every day with the arrow keys", () => {
    show();
    fireEvent.focus(chart());
    expect(chart()).toHaveAttribute("aria-valuetext", "Today, so far: 2 messages");

    fireEvent.keyDown(chart(), { key: "ArrowLeft" });
    expect(chart()).toHaveAttribute("aria-valuetext", "Tue, Dec 22: 1 messages");
    expect(screen.getByText("1 messages")).toBeInTheDocument();

    fireEvent.keyDown(chart(), { key: "Home" });
    expect(chart()).toHaveAttribute("aria-valuenow", "1");
    fireEvent.keyDown(chart(), { key: "ArrowLeft" });
    expect(chart()).toHaveAttribute("aria-valuetext", "Sat, Dec 19: 0 messages");

    fireEvent.keyDown(chart(), { key: "End" });
    expect(chart()).toHaveAttribute("aria-valuenow", "5");
    fireEvent.keyDown(chart(), { key: "Escape" });
    expect(screen.queryByText("2 messages")).not.toBeInTheDocument();
  });

  it("is a flat line, not broken, when nothing happened", () => {
    const { container } = render(
      <TrendChart label="Quiet" points={points.map(({ day }) => ({ day, value: 0 }))} describe={String} />,
    );
    expect(container.querySelector("path[fill='none']")!.getAttribute("d")).toBe("M0,100 L25,100 L50,100 L75,100 L100,100");
  });

  it("shortens big numbers on the scale", () => {
    render(<TrendChart label="Busy" points={[...points, { day: "2026-12-24", value: 38_000 }]} describe={String} />);
    expect(screen.getByText("40K")).toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument();
  });
});
