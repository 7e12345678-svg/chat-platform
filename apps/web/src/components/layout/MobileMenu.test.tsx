import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MobileMenu } from "./MobileMenu";

afterEach(cleanup);

describe("MobileMenu", () => {
  it("renders nothing while closed", () => {
    render(
      <MobileMenu open={false} onClose={vi.fn()}>
        <button type="button">User settings</button>
      </MobileMenu>,
    );

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("runs the tapped action, then closes", () => {
    const onClose = vi.fn();
    const openSettings = vi.fn();

    render(
      <MobileMenu open onClose={onClose}>
        <p>Dara</p>
        <button type="button" onClick={openSettings}>
          User settings
        </button>
      </MobileMenu>,
    );

    fireEvent.click(screen.getByText("Dara"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "User settings" }));
    expect(openSettings).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the backdrop and with Escape", () => {
    const onClose = vi.fn();

    render(
      <MobileMenu open onClose={onClose}>
        <p>Menu content</p>
      </MobileMenu>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Close menu" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
