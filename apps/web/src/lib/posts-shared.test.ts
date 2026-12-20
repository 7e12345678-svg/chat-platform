import { describe, expect, it } from "vitest";

import { formatCount } from "@/lib/posts-client";
import { isSharedPostText } from "@/lib/chat/messages";
import { extractHashtags, isPostReaction, postIdFromLink, postLink, splitCaption } from "@/lib/posts-shared";

describe("extractHashtags", () => {
  it("finds unique lower-case tags", () => {
    expect(extractHashtags("Sunset #Angkor #angkor #trip_2026!")).toEqual(["angkor", "trip_2026"]);
  });

  it("keeps Khmer tags whole (vowel signs and subscripts)", () => {
    expect(extractHashtags("ព្រឹកនេះ #អង្គរវត្ត ស្អាតណាស់")).toEqual(["អង្គរវត្ត"]);
  });

  it("skips numbers, URL fragments and emails", () => {
    expect(extractHashtags("#1 at https://x.test/a#top and a&#39;b")).toEqual([]);
    expect(extractHashtags("me#tag")).toEqual([]);
  });

  it("at most 20", () => {
    const text = Array.from({ length: 30 }, (_, i) => `#tag${i}`).join(" ");
    expect(extractHashtags(text)).toHaveLength(20);
  });
});

describe("splitCaption", () => {
  it("splits text, #tags and @mentions", () => {
    expect(splitCaption("Hi @dara, see #Angkor!")).toEqual([
      { text: "Hi " },
      { text: "@dara", username: "dara" },
      { text: ", see " },
      { text: "#Angkor", hashtag: "angkor" },
      { text: "!" },
    ]);
  });

  it("leaves emails alone", () => {
    expect(splitCaption("mail me@test.com")).toEqual([{ text: "mail me@test.com" }]);
  });
});

describe("small helpers", () => {
  it("isPostReaction", () => {
    expect(isPostReaction("😂")).toBe(true);
    expect(isPostReaction("🍕")).toBe(false);
  });

  it("formatCount", () => {
    expect(formatCount(999)).toBe("999");
    expect(formatCount(1000)).toBe("1K");
    expect(formatCount(1250)).toBe("1.3K");
    expect(formatCount(2_400_000)).toBe("2.4M");
  });
});

describe("links to posts", () => {
  const ID = "44444444-4444-4444-8444-444444444444";
  const ORIGIN = "https://chat.example";

  it("round-trips through postLink", () => {
    expect(postLink(ORIGIN, ID)).toBe(`${ORIGIN}/?post=${ID}`);
    expect(postIdFromLink(postLink(ORIGIN, ID), ORIGIN)).toBe(ID);
  });

  it("only this site's post links", () => {
    expect(postIdFromLink(`https://evil.example/?post=${ID}`, ORIGIN)).toBeNull();
    expect(postIdFromLink(`${ORIGIN}/other?post=${ID}`, ORIGIN)).toBeNull();
    expect(postIdFromLink(`${ORIGIN}/?post=nope`, ORIGIN)).toBeNull();
    expect(postIdFromLink("not a url", ORIGIN)).toBeNull();
  });

  it("recognises a message that is only a shared post", () => {
    expect(isSharedPostText(`  ${ORIGIN}/?post=${ID} `)).toBe(true);
    expect(isSharedPostText(`look ${ORIGIN}/?post=${ID}`)).toBe(false);
    expect(isSharedPostText(`${ORIGIN}/?c=${ID}`)).toBe(false);
  });
});
