import { describe, expect, it } from "vitest";

import { formatStatus, mapProfileRow, readStatus } from "./profile";
import { StatusInputSchema } from "./profile-schemas";

const row = {
  id: "u1",
  username: "ana",
  display_name: "Ana",
  avatar_url: null,
};

describe("custom status", () => {
  it("is absent when not set", () => {
    expect(mapProfileRow(row)).not.toHaveProperty("status");
  });

  it("maps a live status", () => {
    const profile = mapProfileRow({ ...row, status_emoji: "📅", status_text: "In a meeting", status_expires_at: null });
    expect(profile.status).toEqual({ emoji: "📅", text: "In a meeting", expiresAt: null });
    expect(formatStatus(profile.status)).toBe("📅 In a meeting");
  });

  it("hides an expired status", () => {
    const now = Date.parse("2026-12-20T12:00:00Z");
    expect(
      readStatus({ ...row, status_text: "Away", status_expires_at: "2026-12-20T11:59:00Z" }, now),
    ).toBeNull();
    expect(
      readStatus({ ...row, status_text: "Away", status_expires_at: "2026-12-20T12:30:00Z" }, now),
    ).toMatchObject({ text: "Away" });
  });

  it("validates input", () => {
    expect(StatusInputSchema.safeParse(null).success).toBe(true);
    expect(StatusInputSchema.safeParse({ text: "x".repeat(81) }).success).toBe(false);
    expect(StatusInputSchema.safeParse({ text: "Hi", clearAfterMinutes: 0 }).success).toBe(false);
  });
});
