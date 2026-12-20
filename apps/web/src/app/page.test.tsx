// @vitest-environment node
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import HomePage from "./page";

describe("the page the server sends", () => {
  it("is the app's outline, without words: only the browser knows the language", () => {
    const html = renderToString(<HomePage />);
    expect(html).toContain('aria-label="Loading"');
    // Enough rows to fill a phone.
    expect(html.match(/<li/g)?.length ?? 0).toBeGreaterThanOrEqual(9);
    expect(html.replace(/<[^>]*>/g, "").trim()).toBe("");
  });

  it("asks for the chat list while the app's code is still downloading", () => {
    const hint = /<link rel="preload"[^>]*>/.exec(renderToString(<HomePage />))?.[0];
    expect(hint).toContain('href="/api/conversations"');
    expect(hint).toContain('as="fetch"');
    // Without it the browser can't reuse the answer for fetch().
    expect(hint).toContain("crossorigin");
  });
});
