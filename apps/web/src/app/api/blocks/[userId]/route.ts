import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ userId: string }>;
}

/**
 * ============================================================
 * DELETE /api/blocks/[userId]   → unblock
 * ============================================================
 */
export async function DELETE(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return NextResponse.json(
      { success: false, message: "Authentication required" },
      { status: 401 },
    );
  }

  const { userId } = await params;

  if (!isUuid(userId)) {
    return NextResponse.json(
      { success: false, message: "A valid userId is required" },
      { status: 400 },
    );
  }

  const { error } = await createSupabaseAdminClient()
    .from("blocks")
    .delete()
    .eq("blocker_id", user.id)
    .eq("blocked_id", userId);

  if (error) {
    console.error("Failed to unblock user:", error);
    return NextResponse.json(
      { success: false, message: "Failed to unblock user" },
      { status: 500 },
    );
  }

  return NextResponse.json({ success: true, data: { blocked: false } });
}
