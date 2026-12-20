import { describe, expect, it } from "vitest";

import { summarizeReactions, withMyReactions } from "@/lib/chat/reactions-shared";

const row = (message_id: string, user_id: string, emoji: string) => ({ message_id, user_id, emoji });

describe("summarizeReactions", () => {
  it("counts each emoji per message and knows which are mine", () => {
    const result = summarizeReactions(
      [row("m1", "me", "❤️"), row("m1", "dara", "❤️"), row("m1", "dara", "😂"), row("m2", "dara", "🔥")],
      "me",
    );

    expect(result).toEqual({
      m1: [
        { emoji: "❤️", count: 2, reacted: true },
        { emoji: "😂", count: 1, reacted: false },
      ],
      m2: [{ emoji: "🔥", count: 1, reacted: false }],
    });
  });
});

describe("withMyReactions", () => {
  const saved = {
    m1: [
      { emoji: "❤️", count: 2, reacted: false },
      { emoji: "😂", count: 1, reacted: true },
    ],
  };
  const tap = (emoji: string, reacted: boolean, messageId = "m1") => ({ messageId, emoji, reacted });

  it("adds mine to the others, and a new emoji at the end", () => {
    expect(withMyReactions(saved, [tap("❤️", true), tap("🔥", true)]).m1).toEqual([
      { emoji: "❤️", count: 3, reacted: true },
      { emoji: "😂", count: 1, reacted: true },
      { emoji: "🔥", count: 1, reacted: true },
    ]);
    expect(withMyReactions(saved, [tap("🔥", true, "m2")]).m2).toEqual([{ emoji: "🔥", count: 1, reacted: true }]);
  });

  it("takes mine back, and the emoji with it when nobody else used it", () => {
    expect(withMyReactions(saved, [tap("😂", false)]).m1).toEqual([saved.m1[0]]);
    expect(withMyReactions(saved, [tap("❤️", true), tap("❤️", false)])).toEqual(saved);
  });

  it("changes nothing once the server has the same", () => {
    expect(withMyReactions(saved, [tap("😂", true), tap("❤️", false), tap("👍", false, "m2")])).toBe(saved);
  });
});
