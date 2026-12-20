import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

/**
 * ============================================================
 * POST /api/conversations/[conversationId]/read
 * ============================================================
 *
 * "I have seen everything in this conversation up to now":
 * sets my conversation_members.last_read_at, which drives the
 * unread count. Only updates my own membership row, so a
 * non-member gets 403.
 */
export async function POST(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return NextResponse.json(
      { success: false, message: "Authentication required" },
      { status: 401 },
    );
  }

  const { conversationId } = await params;
  const lastReadAt = new Date().toISOString();

  const { data, error } = await createSupabaseAdminClient()
    .from("conversation_members")
    .update({ last_read_at: lastReadAt })
    .eq("conversation_id", conversationId)
    .eq("user_id", user.id)
    .select("conversation_id");

  if (error) {
    console.error("Failed to mark conversation as read:", error);
    return NextResponse.json(
      { success: false, message: "Failed to mark as read" },
      { status: 500 },
    );
  }

  if (!data || data.length === 0) {
    return NextResponse.json(
      { success: false, message: "You are not a member of this conversation" },
      { status: 403 },
    );
  }

  return NextResponse.json({ success: true, data: { lastReadAt } });
}
