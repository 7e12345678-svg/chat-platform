// @vitest-environment node
import { describe, expect, it } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

import { loadStoryFeed, sniffImageType } from "./stories";

const ME = "11111111-1111-4111-8111-111111111111";
const FRIEND = "22222222-2222-4222-8222-222222222222";
const LATER = "2999-01-01T00:00:00Z";

describe("sniffImageType", () => {
  it("detects real image formats and rejects others", () => {
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffImageType(new TextEncoder().encode("GIF89a"))).toBe("image/gif");
    expect(sniffImageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffImageType(new TextEncoder().encode("<html><script>"))).toBeNull();
  });
});

describe("loadStoryFeed", () => {
  it("groups my and my friends' stories and marks what I've seen", async () => {
    const fake = createFakeSupabase((query: FakeQuery) => {
      switch (query.table) {
        case "friend_requests":
          return { data: [{ requester_id: ME, addressee_id: FRIEND }], error: null };
        case "blocks":
          return { data: [], error: null };
        case "stories":
          return {
            data: [
              { id: "s1", user_id: FRIEND, kind: "text", image_path: null, text: "hi", background: "ocean", created_at: "2026-12-20T10:00:00Z", expires_at: LATER },
              { id: "s2", user_id: FRIEND, kind: "image", image_path: `${FRIEND}/a.jpg`, text: null, background: null, created_at: "2026-12-20T11:00:00Z", expires_at: LATER },
              { id: "s3", user_id: ME, kind: "text", image_path: null, text: "me", background: "bogus", created_at: "2026-12-20T09:00:00Z", expires_at: LATER },
            ],
            error: null,
          };
        case "profiles":
          return {
            data: [
              { id: ME, username: "me", display_name: "Me", avatar_url: null },
              { id: FRIEND, username: "fr", display_name: "Friend", avatar_url: null },
            ],
            error: null,
          };
        case "story_views": {
          const forViewer = query.filters.some(([, column]) => column === "viewer_id");
          return forViewer
            ? { data: [{ story_id: "s1" }], error: null }
            : { data: [{ story_id: "s3" }, { story_id: "s3" }], error: null };
        }
        default:
          return { data: null, error: null };
      }
    });

    const client = Object.assign(fake.client, {
      storage: {
        from: () => ({
          createSignedUrls: async (paths: string[]) => ({
            data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}` })),
            error: null,
          }),
        }),
      },
    });

    const feed = await loadStoryFeed(client as never, ME);

    expect(feed.mine?.stories).toEqual([
      expect.objectContaining({ id: "s3", viewed: true, viewCount: 2, background: "indigo" }),
    ]);
    expect(feed.friends).toHaveLength(1);
    expect(feed.friends[0].hasUnseen).toBe(true);
    expect(feed.friends[0].stories.map((story) => [story.id, story.viewed])).toEqual([
      ["s1", true],
      ["s2", false],
    ]);
    expect(feed.friends[0].stories[1].imageUrl).toBe(`https://signed/${FRIEND}/a.jpg`);

    const storiesQuery = fake.calls.find((call) => call.table === "stories");
    expect(storiesQuery?.filters).toContainEqual(["in", "user_id", [ME, FRIEND]]);
  });
});
