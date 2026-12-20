import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { isUuid } from "@/lib/profiles/profile";
import { getHiddenFromIds, getMutedStoryUserIds } from "@/lib/stories";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * GET /api/stories/prefs
 * data: { mutedUserIds, hiddenFromUserIds }
 *   muted: friends whose stories I don't want in my bar
 *   hidden: people who can't see my stories
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const supabase = createSupabaseAdminClient();
  const [muted, hidden] = await Promise.all([
    getMutedStoryUserIds(supabase, user.id),
    getHiddenFromIds(supabase, user.id),
  ]);

  return NextResponse.json({
    success: true,
    data: { mutedUserIds: [...muted], hiddenFromUserIds: [...hidden] },
  });
}

/**
 * POST /api/stories/prefs
 * Body { userId, pref: "mute" | "hide", value: boolean }
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const body = await request.json().catch(() => null);
  const userId = body?.userId;
  const pref = body?.pref;
  const value = body?.value;

  if (!isUuid(userId) || (pref !== "mute" && pref !== "hide") || typeof value !== "boolean") {
    return jsonError("userId, pref and value are required", 400);
  }

  if (userId === user.id) {
    return jsonError("That's you", 400);
  }

  const supabase = createSupabaseAdminClient();
  const table = pref === "mute" ? "story_mutes" : "story_hidden";
  const row: Record<string, string> =
    pref === "mute" ? { user_id: user.id, muted_user_id: userId } : { owner_id: user.id, hidden_user_id: userId };

  let error;

  if (value) {
    ({ error } = await supabase
      .from(table)
      .upsert(row, {
        onConflict: pref === "mute" ? "user_id,muted_user_id" : "owner_id,hidden_user_id",
        ignoreDuplicates: true,
      }));
  } else {
    let query = supabase.from(table).delete();

    for (const [column, id] of Object.entries(row)) {
      query = query.eq(column, id);
    }

    ({ error } = await query);
  }

  if (error) {
    console.error("Failed to save story preference:", error);
    return jsonError("Could not save", 500);
  }

  return NextResponse.json({ success: true, data: { userId, pref, value } });
}
