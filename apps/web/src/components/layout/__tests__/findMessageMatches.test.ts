import { describe, expect, it } from "vitest";

import { findMessageMatches, type Message } from "../ChatArea";

const message = (id: string, text: string, extra: Partial<Message> = {}): Message => ({
  id,
  sender: "other",
  text,
  time: "10:00",
  ...extra,
});

describe("findMessageMatches", () => {
  it("matches text case-insensitively, in time order", () => {
    const messages = [
      message("1", "Hello world"),
      message("2", "nothing"),
      message("3", "HELLO again"),
    ];

    expect(findMessageMatches(messages, "hello")).toEqual(["1", "3"]);
  });

  it("matches file names and skips deleted messages", () => {
    const messages = [
      message("1", "", { file: { name: "Hello.pdf", size: 1, type: "application/pdf", url: null } }),
      message("2", "hello", { deleted: true }),
    ];

    expect(findMessageMatches(messages, "hello")).toEqual(["1"]);
  });

  it("returns nothing for an empty query", () => {
    expect(findMessageMatches([message("1", "hi")], "   ")).toEqual([]);
  });
});
