// @vitest-environment node
import { describe, expect, it } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

import {
  canViewPost,
  CreatePostSchema,
  isLivePost,
  mediaKindForPath,
  readCursor,
  scheduleProblem,
  sniffMediaKind,
  UpdatePostSchema,
  validatePostFile,
} from "./posts";
import { mediaAspect } from "./posts-client";

const ME = "11111111-1111-4111-8111-111111111111";
const FRIEND = "22222222-2222-4222-8222-222222222222";
const FILE = "33333333-3333-4333-8333-333333333333";

const MB = 1024 * 1024;

describe("validatePostFile", () => {
  it("accepts photos up to 10 MB and videos up to 50 MB", () => {
    expect(validatePostFile({ type: "image/jpeg", size: 10 * MB })).toBeNull();
    expect(validatePostFile({ type: "video/mp4", size: 50 * MB })).toBeNull();
    expect(validatePostFile({ type: "video/quicktime", size: MB })).toBeNull();
  });

  it("rejects other types, empty and oversized files", () => {
    expect(validatePostFile({ type: "application/pdf", size: MB })).toMatch(/Only photos/);
    expect(validatePostFile({ type: "image/png", size: 0 })).toBe("This file is empty");
    expect(validatePostFile({ type: "image/png", size: 10 * MB + 1 })).toBe("Photos can be at most 10 MB");
    expect(validatePostFile({ type: "video/webm", size: 50 * MB + 1 })).toBe("Videos can be at most 50 MB");
  });
});

describe("mediaKindForPath", () => {
  it("knows my own uploads by extension", () => {
    expect(mediaKindForPath(`${ME}/${FILE}.jpg`, ME)).toBe("image");
    expect(mediaKindForPath(`${ME}/${FILE}.mov`, ME)).toBe("video");
  });

  it("rejects other people's folders and odd paths", () => {
    expect(mediaKindForPath(`${FRIEND}/${FILE}.jpg`, ME)).toBeNull();
    expect(mediaKindForPath(`${ME}/../${FILE}.jpg`, ME)).toBeNull();
    expect(mediaKindForPath(`${ME}/${FILE}.exe`, ME)).toBeNull();
    expect(mediaKindForPath(`${ME}/not-a-uuid.jpg`, ME)).toBeNull();
  });
});

describe("sniffMediaKind", () => {
  const bytes = (...values: number[]) => new Uint8Array([...values, ...new Array(32).fill(0)]);

  it("finds photos and videos from their first bytes", () => {
    expect(sniffMediaKind(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image");
    expect(sniffMediaKind(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image");
    expect(sniffMediaKind(bytes(0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70))).toBe("video"); // mp4 / mov
    expect(sniffMediaKind(bytes(0x1a, 0x45, 0xdf, 0xa3))).toBe("video"); // webm
  });

  it("rejects anything else", () => {
    expect(sniffMediaKind(new TextEncoder().encode("<html><script>"))).toBeNull();
  });
});

describe("input schemas", () => {
  it("needs a caption or media", () => {
    expect(CreatePostSchema.safeParse({}).success).toBe(false);
    expect(CreatePostSchema.safeParse({ caption: "   " }).success).toBe(false);
    expect(CreatePostSchema.safeParse({ caption: "hi" }).data).toEqual({ caption: "hi", visibility: "friends", media: [], isReel: false, publish: "now" });
    expect(CreatePostSchema.safeParse({ media: [{ path: "x" }] }).success).toBe(true);
  });

  it("limits media and caption length", () => {
    const media = Array.from({ length: 11 }, () => ({ path: "x" }));
    expect(CreatePostSchema.safeParse({ media }).success).toBe(false);
    expect(CreatePostSchema.safeParse({ caption: "a".repeat(2201) }).success).toBe(false);
  });

  it("edits only caption and visibility", () => {
    expect(UpdatePostSchema.safeParse({ visibility: "public" }).success).toBe(true);
    expect(UpdatePostSchema.safeParse({}).success).toBe(false);
    expect(UpdatePostSchema.safeParse({ media: [] }).success).toBe(false);
  });
});

describe("readCursor / mediaAspect", () => {
  it("accepts ISO dates only", () => {
    expect(readCursor("2026-12-20T10:00:00.000Z")).toBe("2026-12-20T10:00:00.000Z");
    expect(readCursor("drop table")).toBeNull();
    expect(readCursor(null)).toBeNull();
  });

  it("keeps media between 4:5 and 1.91:1", () => {
    expect(mediaAspect(1080, 1920)).toBe(0.8);
    expect(mediaAspect(4000, 1000)).toBe(1.91);
    expect(mediaAspect(null, null)).toBe(1);
  });
});

describe("canViewPost", () => {
  const db = (friends: string[], blocked: string[] = []) =>
    createFakeSupabase((query: FakeQuery) => {
      if (query.table === "friend_requests") {
        return { data: friends.map((id) => ({ requester_id: ME, addressee_id: id })), error: null };
      }
      if (query.table === "blocks") {
        return {
          data: query.columns === "blocked_id" ? blocked.map((id) => ({ blocked_id: id })) : [],
          error: null,
        };
      }
      return { data: [], error: null };
    }).client as never;

  it("shows friends-only posts to friends, public posts to everyone", async () => {
    expect(await canViewPost(db([FRIEND]), ME, { user_id: FRIEND, visibility: "friends" })).toBe(true);
    expect(await canViewPost(db([]), ME, { user_id: FRIEND, visibility: "friends" })).toBe(false);
    expect(await canViewPost(db([]), ME, { user_id: FRIEND, visibility: "public" })).toBe(true);
    expect(await canViewPost(db([]), ME, { user_id: ME, visibility: "friends" })).toBe(true);
  });

  it("never across a block", async () => {
    expect(await canViewPost(db([FRIEND], [FRIEND]), ME, { user_id: FRIEND, visibility: "public" })).toBe(false);
  });
});

describe("drafts and scheduling", () => {
  const NOW = Date.parse("2026-12-20T10:00:00Z");

  it("scheduleProblem: 5 minutes to 60 days ahead", () => {
    expect(scheduleProblem("2026-12-20T10:06:00Z", NOW)).toBeNull();
    expect(scheduleProblem("2026-12-20T10:02:00Z", NOW)).toBe("Pick a time at least 5 minutes from now");
    expect(scheduleProblem("2027-03-01T10:00:00Z", NOW)).toBe("You can schedule up to 60 days ahead");
    expect(scheduleProblem("soon", NOW)).toBe("Pick a time to share it");
  });

  it("isLivePost: not a draft and its time has come", () => {
    expect(isLivePost({ is_draft: false, created_at: "2026-12-20T09:00:00Z" }, NOW)).toBe(true);
    expect(isLivePost({ is_draft: true, created_at: "2026-12-20T09:00:00Z" }, NOW)).toBe(false);
    expect(isLivePost({ is_draft: false, created_at: "2026-12-20T11:00:00Z" }, NOW)).toBe(false);
  });

  it("CreatePostSchema: schedule needs a time", () => {
    expect(CreatePostSchema.safeParse({ caption: "hi", publish: "schedule" }).success).toBe(false);
    expect(
      CreatePostSchema.safeParse({ caption: "hi", publish: "schedule", scheduledAt: "2026-12-21T09:00:00.000Z" }).success,
    ).toBe(true);
    expect(CreatePostSchema.safeParse({ caption: "hi", publish: "later" }).success).toBe(false);
  });
});
