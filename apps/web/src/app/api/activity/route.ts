import { NextResponse } from "next/server";

import { loadActivity } from "@/lib/activity";
import { requireUser } from "@/lib/auth/requireUser";
import { sendDueMessages } from "@/lib/chat/scheduled";
import { notifyDuePosts } from "@/lib/post-publishing";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * GET /api/activity
 * data: { items: ApiActivity[], unreadCount }  (latest 50)
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  try {
    const supabase = createSupabaseAdminClient();
    // Polled every minute by open apps: a good moment to send the
    // mentions of scheduled posts that just went out, and the
    // scheduled messages whose time has come.
    await Promise.all([notifyDuePosts(supabase), sendDueMessages(supabase)]);

    return NextResponse.json({ success: true, data: await loadActivity(supabase, user.id) });
  } catch (error) {
    console.error("Failed to load activity:", error);
    return jsonError("Failed to load notifications", 500);
  }
}

/** POST /api/activity  — mark all my notifications read. */
export async function POST() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { error } = await createSupabaseAdminClient()
    .from("activity_notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .is("read_at", null);

  if (error) {
    console.error("Failed to mark activity read:", error);
    return jsonError("Failed to update notifications", 500);
  }

  return NextResponse.json({ success: true, data: { read: true } });
}
