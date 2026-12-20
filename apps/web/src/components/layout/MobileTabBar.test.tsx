import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MobileTabBar } from "./MobileTabBar";

afterEach(cleanup);

describe("MobileTabBar", () => {
  it("marks the current tab and shows badges", () => {
    render(<MobileTabBar active="reels" chatBadge={3} notificationBadge={120} onSelect={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Reels" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "Chats (3)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Notifications (99+)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Feed" }).getAttribute("aria-current")).toBeNull();
  });

  it("reports the tab tapped", () => {
    const onSelect = vi.fn();
    render(<MobileTabBar active="chats" onSelect={onSelect} />);

    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));

    expect(onSelect.mock.calls).toEqual([["search"], ["notifications"]]);
  });
});
