import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { loadFriendsOverview } from "@/lib/friends/friends";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/**
 * ============================================================
 * GET /api/friends
 * ============================================================
 *
 * { friends, incoming, outgoing, blocked } for the signed-in
 * user.
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return NextResponse.json(
      { success: false, message: "Authentication required" },
      { status: 401 },
    );
  }

  const result = await loadFriendsOverview(createSupabaseAdminClient(), user.id);

  if (!result.ok) {
    return NextResponse.json(
      { success: false, message: "Failed to load friends" },
      { status: 500 },
    );
  }

  return NextResponse.json({ success: true, data: result.data });
}
