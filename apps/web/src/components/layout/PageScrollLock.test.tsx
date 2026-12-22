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

  // iOS opens a Home Screen app a status bar short and only grows it to
  // the whole screen when the page is that tall: a page as tall as what
  // the app opened with (100%) keeps an empty strip under the tab bar.
  it("makes the locked page as tall as the whole screen in a Home Screen app, but not in a browser tab", () => {
    const rules = cssRules(readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8"));
    const lockRules = rules.filter((rule) =>
      ["html.app-page-locked", "html.app-page-locked body"].every((selector) => rule.selectors.includes(selector)),
    );
    const inBrowserTab = lockRules.filter((rule) => rule.media === null);
    const inHomeScreenApp = lockRules.filter((rule) => /\(display-mode:\s*standalone\)/.test(rule.media ?? ""));

    // A browser tab: what's visible (100vh can be taller, under the address bar).
    expect(inBrowserTab.map((rule) => heightOf(rule))).toEqual(["100%"]);
    // An installed app: the whole screen, set after the tab rule so it wins.
    expect(inHomeScreenApp.map((rule) => heightOf(rule))).toEqual(["100vh"]);
    expect(rules.indexOf(inHomeScreenApp[0])).toBeGreaterThan(rules.indexOf(inBrowserTab[0]));
  });
});

interface CssRule {
  media: string | null;
  selectors: string[];
  declarations: string;
}

/** A stylesheet's rules, each with the @media block it sits in (if any). */
function cssRules(css: string): CssRule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: CssRule[] = [];
  const openBlocks: string[] = [];
  let start = 0;

  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "{") {
      // Whatever ended with ";" before this block (an @import) is not its header.
      openBlocks.push((text.slice(start, index).split(";").pop() ?? "").trim());
      start = index + 1;
    } else if (text[index] === "}") {
      const header = openBlocks.pop() ?? "";
      if (!header.startsWith("@")) {
        rules.push({
          media: openBlocks.find((block) => block.startsWith("@media")) ?? null,
          selectors: header.split(",").map((selector) => selector.trim().replace(/\s+/g, " ")),
          declarations: text.slice(start, index),
        });
      }
      start = index + 1;
    }
  }

  return rules;
}

function heightOf(rule: CssRule): string | undefined {
  return /(?:^|;)\s*height:\s*([^;]+)/.exec(rule.declarations)?.[1].trim();
}
