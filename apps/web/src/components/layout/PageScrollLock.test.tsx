import { readFileSync } from "node:fs";
import path from "node:path";

import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "./AppShell";
import { PAGE_LOCK_CLASS, PageScrollLock } from "./PageScrollLock";

/* The chat app fills one screen: the page itself must not
 * scroll or bounce (iOS), only the lists inside it. */

let scrollY = 0;
const scrollTo = vi.fn(() => {
  scrollY = 0;
});

beforeEach(() => {
  scrollY = 0;
  scrollTo.mockClear();
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => scrollY);
  vi.stubGlobal("scrollTo", scrollTo);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("PageScrollLock", () => {
  it("locks the page while the app is on screen", () => {
    const { unmount } = render(<PageScrollLock />);

    expect(document.documentElement.classList.contains(PAGE_LOCK_CLASS)).toBe(true);

    unmount();
    expect(document.documentElement.classList.contains(PAGE_LOCK_CLASS)).toBe(false);
  });

  it("AppShell turns the lock on", () => {
    render(<AppShell sidebar={null}>content</AppShell>);

    expect(document.documentElement.classList.contains(PAGE_LOCK_CLASS)).toBe(true);
  });

  it("scrolls the page back when the keyboard closes (iOS leaves it shifted)", () => {
    render(<PageScrollLock />);
    scrollY = 220;

    document.dispatchEvent(new FocusEvent("focusout"));

    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it("puts a page that drifted back in place", () => {
    render(<PageScrollLock />);
    scrollY = 300;

    window.dispatchEvent(new Event("scroll"));

    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it("leaves the page alone while typing (iOS keeps the field above the keyboard)", () => {
    const { container } = render(
      <>
        <PageScrollLock />
        <input aria-label="message" />
      </>,
    );
    container.querySelector("input")!.focus();
    scrollY = 250;

    window.dispatchEvent(new Event("scroll"));

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("does nothing when the page is already in place", () => {
    render(<PageScrollLock />);

    document.dispatchEvent(new FocusEvent("focusout"));

    expect(scrollTo).not.toHaveBeenCalled();
  });
});

/* iPhone Home Screen app: with the body pinned (position: fixed) the app
 * opened a screen too short, a gap under the tab bar. The chat screen,
 * pinned itself with fixed inset-0, always filled the screen. */
describe("AppShell on an iPhone Home Screen app", () => {
  it("is pinned to the screen itself, like the chat screen, instead of sized by 100dvh", () => {
    const { container } = render(<AppShell sidebar={null}>content</AppShell>);
    const classes = (container.firstElementChild as HTMLElement).className.split(/\s+/);

    expect(classes).toEqual(expect.arrayContaining(["fixed", "inset-0"]));
    expect(classes.filter((name) => /dvh|h-screen/.test(name))).toEqual([]);
  });

  it("leaves the body unpinned", () => {
    const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");
    const bodyRules = [...css.matchAll(/html\.app-page-locked body\s*\{([^}]*)\}/g)].map((match) => match[1]);

    expect(bodyRules.length).toBeGreaterThan(0);
    expect(bodyRules.join("\n")).not.toMatch(/position:\s*fixed/);
  });
});
