import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/**
 * ============================================================
 * POST /api/profile/heartbeat
 * ============================================================
 *
 * Called about once a minute by an open app tab (and when the
 * tab is closed). Stores profiles.last_seen_at so other people
 * see "last seen 5 min ago" after this user goes offline.
 */
export async function POST() {
  const user = await requireUser();

  if (!user) {
    return NextResponse.json(
      { success: false, message: "Authentication required" },
      { status: 401 },
    );
  }

  const lastSeenAt = new Date().toISOString();

  const { error } = await createSupabaseAdminClient()
    .from("profiles")
    .update({ last_seen_at: lastSeenAt })
    .eq("id", user.id);

  if (error) {
    console.error("Failed to save last seen:", error);
    return NextResponse.json(
      { success: false, message: "Failed to save last seen" },
      { status: 500 },
    );
  }

  return NextResponse.json({ success: true, data: { lastSeenAt } });
}
