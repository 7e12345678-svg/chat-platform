import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { usePullToRefresh } from "./usePullToRefresh";

function List({ onRefresh }: { onRefresh: () => Promise<void> }) {
  const [attach, indicator] = usePullToRefresh<HTMLDivElement>(onRefresh);
  return (
    <div ref={attach} data-testid="list">
      {indicator}
      <p>items</p>
    </div>
  );
}

const touch = (y: number) => ({ touches: [{ clientY: y }] });

afterEach(cleanup);

describe("usePullToRefresh", () => {
  it("pulling far enough at the top refreshes", async () => {
    let finish!: () => void;
    const onRefresh = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(<List onRefresh={onRefresh} />);
    const list = screen.getByTestId("list");

    fireEvent.touchStart(list, touch(100));
    fireEvent.touchMove(list, touch(300));
    expect(screen.getByRole("status", { name: "Release to refresh" })).toBeTruthy();

    fireEvent.touchEnd(list);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("status", { name: "Refreshing…" })).toBeTruthy();

    await act(async () => finish());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("a short pull, or a pull while scrolled down, does nothing", () => {
    const onRefresh = vi.fn(async () => {});
    render(<List onRefresh={onRefresh} />);
    const list = screen.getByTestId("list");

    fireEvent.touchStart(list, touch(100));
    fireEvent.touchMove(list, touch(150));
    expect(screen.getByRole("status", { name: "Pull to refresh" })).toBeTruthy();
    fireEvent.touchEnd(list);

    list.scrollTop = 200;
    fireEvent.touchStart(list, touch(100));
    fireEvent.touchMove(list, touch(400));
    fireEvent.touchEnd(list);

    expect(onRefresh).not.toHaveBeenCalled();
  });
});
