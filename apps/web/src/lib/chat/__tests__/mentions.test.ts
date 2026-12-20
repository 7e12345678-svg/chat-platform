import { describe, expect, it } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

import {
  extractMentionUsernames,
  resolveMentions,
  splitMentions,
} from "../mentions";

describe("extractMentionUsernames", () => {
  it("finds @usernames at the start and after spaces or punctuation", () => {
    expect(extractMentionUsernames("@dara hi (@Sok), see @vann_1!")).toEqual([
      "dara",
      "sok",
      "vann_1",
    ]);
  });

  it("ignores emails, too-short names and duplicates", () => {
    expect(extractMentionUsernames("mail me@test.com @ab @dara @DARA")).toEqual(["dara"]);
  });
});

describe("splitMentions", () => {
  it("splits text into plain and mention parts", () => {
    expect(splitMentions("hi @dara, ok")).toEqual([
      { text: "hi " },
      { text: "@dara", username: "dara" },
      { text: ", ok" },
    ]);
  });

  it("returns the whole text when there is no mention", () => {
    expect(splitMentions("hello")).toEqual([{ text: "hello" }]);
  });
});

describe("resolveMentions", () => {
  it("keeps only other members of the conversation", async () => {
    const fake = createFakeSupabase((query) => {
      if (query.table === "profiles") {
        return { data: [{ id: "me" }, { id: "dara" }, { id: "outsider" }], error: null };
      }

      return { data: [{ user_id: "dara" }], error: null };
    });

    const ids = await resolveMentions(fake.client as never, "c1", "@me @dara @out", "me");

    expect(ids).toEqual(["dara"]);

    const memberQuery = fake.calls.find((call) => call.table === "conversation_members");
    expect(memberQuery?.filters).toContainEqual(["in", "user_id", ["dara", "outsider"]]);
  });

  it("skips the database when nothing is mentioned", async () => {
    const fake = createFakeSupabase(() => ({ data: [], error: null }));

    expect(await resolveMentions(fake.client as never, "c1", "hello", "me")).toEqual([]);
    expect(fake.calls).toHaveLength(0);
  });
});
