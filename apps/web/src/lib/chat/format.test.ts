import { describe, expect, it } from "vitest";

import { findFirstUrl, parseFormatting, stripFormatting } from "./format";

describe("parseFormatting", () => {
  it("keeps plain text as one node", () => {
    expect(parseFormatting("hello world")).toEqual([{ type: "text", text: "hello world" }]);
  });

  it("parses bold, italic, strike and code", () => {
    expect(parseFormatting("a **b** *c* _d_ ~~e~~ `f`")).toEqual([
      { type: "text", text: "a " },
      { type: "bold", children: [{ type: "text", text: "b" }] },
      { type: "text", text: " " },
      { type: "italic", children: [{ type: "text", text: "c" }] },
      { type: "text", text: " " },
      { type: "italic", children: [{ type: "text", text: "d" }] },
      { type: "text", text: " " },
      { type: "strike", children: [{ type: "text", text: "e" }] },
      { type: "text", text: " " },
      { type: "code", text: "f" },
    ]);
  });

  it("nests formatting", () => {
    expect(parseFormatting("**bold _it_**")).toEqual([
      {
        type: "bold",
        children: [
          { type: "text", text: "bold " },
          { type: "italic", children: [{ type: "text", text: "it" }] },
        ],
      },
    ]);
  });

  it("does not format inside code", () => {
    expect(parseFormatting("`**x**`")).toEqual([{ type: "code", text: "**x**" }]);
  });

  it("parses code blocks with an optional language", () => {
    expect(parseFormatting("see\n```js\nconst a = 1;\n```\ndone")).toEqual([
      { type: "text", text: "see\n" },
      { type: "codeblock", text: "const a = 1;" },
      { type: "text", text: "\ndone" },
    ]);
  });

  it("leaves snake_case names and math alone", () => {
    expect(parseFormatting("my_var_name and 2*3*4")).toEqual([
      { type: "text", text: "my_var_name and 2*3*4" },
    ]);
  });

  it("does not treat a lone marker as formatting", () => {
    expect(parseFormatting("5 * 3 = 15")).toEqual([{ type: "text", text: "5 * 3 = 15" }]);
  });

  it("links URLs without trailing punctuation", () => {
    expect(parseFormatting("go to https://example.com/a_b_c.")).toEqual([
      { type: "text", text: "go to " },
      { type: "link", href: "https://example.com/a_b_c", text: "https://example.com/a_b_c" },
      { type: "text", text: "." },
    ]);
  });

  it("never links javascript: or other schemes", () => {
    expect(parseFormatting("javascript:alert(1)")).toEqual([
      { type: "text", text: "javascript:alert(1)" },
    ]);
  });
});

describe("stripFormatting / findFirstUrl", () => {
  it("removes marks", () => {
    expect(stripFormatting("**hi** _there_ `x`")).toBe("hi there x");
  });

  it("finds the first URL outside code", () => {
    expect(findFirstUrl("`https://a.test` then https://b.test/page")).toBe("https://b.test/page");
    expect(findFirstUrl("no links")).toBeNull();
  });
});
