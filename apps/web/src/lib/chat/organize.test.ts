// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  escapeLike,
  FOREVER,
  hitText,
  isMuted,
  muteUntil,
  SearchQuerySchema,
  SettingsPatchSchema,
  type HitRow,
} from "./organize";

const NOW = Date.parse("2026-12-20T10:00:00Z");
const empty = { mutedUntil: null, archivedAt: null, pinnedAt: null, folderId: null };

describe("mute", () => {
  it("is muted only until the stored time", () => {
    expect(isMuted(empty, NOW)).toBe(false);
    expect(isMuted({ ...empty, mutedUntil: "2026-12-20T11:00:00Z" }, NOW)).toBe(true);
    expect(isMuted({ ...empty, mutedUntil: "2026-12-20T09:00:00Z" }, NOW)).toBe(false);
    expect(isMuted({ ...empty, mutedUntil: FOREVER }, NOW)).toBe(true);
  });

  it("turns minutes into an end time (-1 = forever, null = off)", () => {
    expect(muteUntil(60, NOW)).toBe("2026-12-20T11:00:00.000Z");
    expect(muteUntil(-1, NOW)).toBe(FOREVER);
    expect(muteUntil(null, NOW)).toBeNull();
  });
});

describe("SettingsPatchSchema", () => {
  it("accepts the supported fields", () => {
    expect(SettingsPatchSchema.safeParse({ muteMinutes: 60 }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ muteMinutes: -1, archived: true }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ folderId: null }).success).toBe(true);
  });

  it("rejects empty, unknown and invalid input", () => {
    expect(SettingsPatchSchema.safeParse({}).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ hacked: true }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ muteMinutes: -5 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ folderId: "not-a-uuid" }).success).toBe(false);
  });
});

describe("search helpers", () => {
  it("escapes LIKE wildcards", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
  });

  it("needs 2–100 characters", () => {
    expect(SearchQuerySchema.safeParse(" a ").success).toBe(false);
    expect(SearchQuerySchema.parse("  hello   world ")).toBe("hello world");
    expect(SearchQuerySchema.safeParse("x".repeat(101)).success).toBe(false);
  });

  it("describes any kind of message", () => {
    const row: HitRow = {
      id: "m1",
      conversation_id: "c1",
      sender_id: "u1",
      content: null,
      image_url: null,
      created_at: "2026-12-20T10:00:00Z",
      deleted_at: null,
      file_name: null,
      voice_duration_ms: null,
      sticker: null,
      gif_url: null,
      has_poll: false,
      call_info: null,
    };

    expect(hitText({ ...row, content: "hi" })).toBe("hi");
    expect(hitText({ ...row, image_url: "a.jpg" })).toBe("📷 Photo");
    expect(hitText({ ...row, image_url: "me/chat/x-gif.gif" })).toBe("GIF");
    expect(hitText({ ...row, sticker: "🐱" })).toBe("🐱");
    expect(hitText({ ...row, has_poll: true, content: "Lunch?" })).toBe("📊 Lunch?");
    expect(hitText({ ...row, file_name: "a.pdf" })).toBe("📎 a.pdf");
    expect(hitText({ ...row, content: "changed the theme", call_info: { event: "theme", theme: "ocean" } })).toBe(
      "🎨 changed the theme",
    );
    expect(hitText({ ...row, call_info: { callId: "x", status: "ended" } })).toBe("📞 Call");
  });
});
