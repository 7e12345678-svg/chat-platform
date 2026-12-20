// @vitest-environment node
import { existsSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { DisplayNameSchema, UsernameSchema } from "@/lib/profiles/profile-schemas";
import { getDirectKey, isUuid } from "@/lib/profiles/profile";

import { COMPANION_AVATAR, COMPANION_ID, COMPANION_NAME, COMPANION_USERNAME, isCompanion, isCompanionChat } from "./shared";

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";

describe("the AI's identity", () => {
  it("has an id the database accepts, and a picture", () => {
    expect(isUuid(COMPANION_ID)).toBe(true);
    expect(COMPANION_USERNAME).toMatch(/^[a-z0-9_]{3,20}$/);
    expect(existsSync(path.resolve(__dirname, "../../../public", `.${COMPANION_AVATAR}`))).toBe(true);
  });

  it("is told apart from people", () => {
    expect(isCompanion(COMPANION_ID)).toBe(true);
    expect(isCompanion(DARA)).toBe(false);
    expect(isCompanion(null)).toBe(false);
    expect(isCompanion(undefined)).toBe(false);
  });

  it("is recognised by the key of its chat, whoever the other person is", () => {
    expect(isCompanionChat(getDirectKey(ME, COMPANION_ID))).toBe(true);
    expect(isCompanionChat(getDirectKey("ffffffff-ffff-4fff-8fff-ffffffffffff", COMPANION_ID))).toBe(true);
    expect(isCompanionChat(getDirectKey(ME, DARA))).toBe(false);
    // Groups have no key.
    expect(isCompanionChat(null)).toBe(false);
  });
});

describe("pretending to be the AI", () => {
  it("is refused for the username", () => {
    expect(UsernameSchema.safeParse("mitt_ai").success).toBe(false);
    expect(UsernameSchema.safeParse(" Mitt_AI ").success).toBe(false);
    expect(UsernameSchema.safeParse("mitt_ai_fan").success).toBe(true);
  });

  it("is refused for the name, also when it only looks the same", () => {
    for (const name of [COMPANION_NAME, "មិត្តAI", "មិត្ត  ai", "មិត្ត\u200bAI", " មិត្ត A I "]) {
      expect(DisplayNameSchema.safeParse(name).success, name).toBe(false);
    }

    expect(DisplayNameSchema.safeParse("មិត្តភក្តិ").success).toBe(true);
    expect(DisplayNameSchema.safeParse("Mai").success).toBe(true);
  });
});
