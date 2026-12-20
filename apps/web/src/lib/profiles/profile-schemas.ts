import { z } from "zod";

import { COMPANION_USERNAME, isCompanionName } from "@/lib/companion/shared";

/* ============================================================
 * PROFILE VALIDATION (server only)
 *
 * Kept apart from profile.ts, which the browser loads: zod is
 * 130 kB. Mirrors the CHECK constraints in
 * supabase/migrations/20261219000000_private_messenger.sql
 * ============================================================ */

export const StatusInputSchema = z
  .object({
    emoji: z.string().trim().max(16).nullable().optional(),
    text: z.string().trim().max(80, "Status must be at most 80 characters").nullable().optional(),
    /** Minutes until it clears; null/absent = never. Max 7 days. */
    clearAfterMinutes: z.number().int().min(1).max(7 * 24 * 60).nullable().optional(),
  })
  .nullable();

/** Who may start a direct chat with me. */
export const MessagePrivacySchema = z.enum(["everyone", "friends"]);

export const UsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9_]{3,20}$/,
    "Username must be 3–20 characters: lowercase letters, numbers or _",
  )
  // Nobody may pass for the AI.
  .refine((username) => username !== COMPANION_USERNAME, "That username is already taken");

export const DisplayNameSchema = z
  .string()
  .trim()
  .min(1, "Display name is required")
  .max(50, "Display name must be at most 50 characters")
  .refine((name) => !isCompanionName(name), "That name belongs to the AI in this app");
