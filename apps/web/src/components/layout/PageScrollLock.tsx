"use client";

import { useEffect } from "react";

/* ============================================================
 * PAGE SCROLL LOCK (phones, iOS especially)
 *
 * The app fills exactly one screen and scrolls inside its lists.
 * Without this, iOS lets the page itself move: dragging the
 * header, search bar or bottom bar bounces the whole app and
 * shows the black background above or below it, and after the
 * keyboard closes the page can stay shifted up.
 *
 * While mounted: html gets PAGE_LOCK_CLASS (globals.css turns
 * off page scrolling and bouncing), and a page that moved
 * anyway is put back once no text field is focused.
 * ============================================================ */

export const PAGE_LOCK_CLASS = "app-page-locked";

function isTextField(element: Element | null): boolean {
  return (
    element instanceof HTMLElement &&
    (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName))
  );
}

export function PageScrollLock() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add(PAGE_LOCK_CLASS);

    let frame = 0;

    const putPageBack = () => {
      cancelAnimationFrame(frame);

      // Next frame: focus has settled (moving to another field
      // keeps the keyboard open).
      frame = requestAnimationFrame(() => {
        // Keyboard open: iOS moves the page to keep the field
        // in view; leave it.
        if (isTextField(document.activeElement)) {
          return;
        }

        if (window.scrollY !== 0 || window.scrollX !== 0) {
          window.scrollTo(0, 0);
        }
      });
    };

    document.addEventListener("focusout", putPageBack);
    window.addEventListener("scroll", putPageBack, { passive: true });
    window.visualViewport?.addEventListener("resize", putPageBack);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusout", putPageBack);
      window.removeEventListener("scroll", putPageBack);
      window.visualViewport?.removeEventListener("resize", putPageBack);
      root.classList.remove(PAGE_LOCK_CLASS);
    };
  }, []);

  return null;
}
