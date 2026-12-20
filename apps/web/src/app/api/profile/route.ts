import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { mapOwnProfileRow, OWN_PROFILE_SELECT, type ProfileRow } from "@/lib/profiles/profile";
import {
  DisplayNameSchema,
  MessagePrivacySchema,
  StatusInputSchema,
  UsernameSchema,
} from "@/lib/profiles/profile-schemas";
import { isAdmin } from "@/lib/moderation";
import { BioSchema } from "@/lib/social";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = "23505";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/profile
 * ============================================================
 *
 * The signed-in user's own profile.
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const supabase = createSupabaseAdminClient();

  const { data, error } = await supabase
    .from("profiles")
    .select(OWN_PROFILE_SELECT)
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    console.error("Failed to load profile:", error);
    return jsonError("Failed to load profile", 500);
  }

  if (!data) {
    return jsonError("Profile not found", 404);
  }

  // Admins get a link to /admin.
  const admin = await isAdmin(supabase, user.id);

  return NextResponse.json({
    success: true,
    data: { ...mapOwnProfileRow(data as ProfileRow), ...(admin ? { isAdmin: true } : {}) },
  });
}

/**
 * ============================================================
 * PATCH /api/profile
 * ============================================================
 *
 * Body: { displayName?: string, username?: string,
 *         messagePrivacy?: "everyone" | "friends",
 *         status?: { emoji?, text?, clearAfterMinutes? } | null,
 *         bio?: string }
 *
 * status null (or empty emoji + text) clears the status.
 */
export async function PATCH(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const body = await request.json().catch(() => null);

  const update: {
    display_name?: string;
    username?: string;
    message_privacy?: string;
    status_text?: string | null;
    status_emoji?: string | null;
    status_expires_at?: string | null;
    updated_at?: string;
    bio?: string | null;
  } = {};

  if (body?.status !== undefined) {
    const parsed = StatusInputSchema.safeParse(body.status);

    if (!parsed.success) {
      return jsonError(parsed.error.issues[0]?.message ?? "Invalid status", 400);
    }

    const text = parsed.data?.text || null;
    const emoji = parsed.data?.emoji || null;
    const minutes = parsed.data?.clearAfterMinutes ?? null;
    const isSet = Boolean(text || emoji);

    update.status_text = isSet ? text : null;
    update.status_emoji = isSet ? emoji : null;
    update.status_expires_at =
      isSet && minutes ? new Date(Date.now() + minutes * 60_000).toISOString() : null;
  }

  if (body?.displayName !== undefined) {
    const parsed = DisplayNameSchema.safeParse(body.displayName);

    if (!parsed.success) {
      return jsonError(parsed.error.issues[0].message, 400);
    }

    update.display_name = parsed.data;
  }

  if (body?.username !== undefined) {
    const parsed = UsernameSchema.safeParse(body.username);

    if (!parsed.success) {
      return jsonError(parsed.error.issues[0].message, 400);
    }

    update.username = parsed.data;
  }

  if (body?.messagePrivacy !== undefined) {
    const parsed = MessagePrivacySchema.safeParse(body.messagePrivacy);

    if (!parsed.success) {
      return jsonError("Invalid message privacy setting", 400);
    }

    update.message_privacy = parsed.data;
  }

  if (body?.bio !== undefined) {
    const parsed = BioSchema.safeParse(body.bio);

    if (!parsed.success) {
      return jsonError(parsed.error.issues[0]?.message ?? "Invalid bio", 400);
    }

    update.bio = parsed.data || null;
  }

  if (Object.keys(update).length === 0) {
    return jsonError("Nothing to update", 400);
  }

  update.updated_at = new Date().toISOString();

  const supabase = createSupabaseAdminClient();

  const { data, error } = await supabase
    .from("profiles")
    .update(update)
    .eq("id", user.id)
    .select(OWN_PROFILE_SELECT)
    .maybeSingle();

  if (error?.code === UNIQUE_VIOLATION) {
    return jsonError("That username is already taken", 409);
  }

  if (error) {
    console.error("Failed to update profile:", error);
    return jsonError("Failed to update profile", 500);
  }

  if (!data) {
    return jsonError("Profile not found", 404);
  }

  return NextResponse.json({
    success: true,
    data: mapOwnProfileRow(data as ProfileRow),
  });
}
