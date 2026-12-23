import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { requireAdmin } from "@/lib/moderation";
import { isUuid } from "@/lib/profiles/profile";
import { schedulePush, sendPushToUsers } from "@/lib/push";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { SUPPORT_PARAM, SUPPORT_SELECT, SupportActionSchema, toSupportRequest, type SupportRow } from "@/lib/support";

interface RouteContext {
  params: Promise<{ requestId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/admin/support/[requestId]
 * ============================================================
 *
 * Admins only.
 *   { action: "reply", reply }  answer it (they get a notification)
 *   { action: "close" }         close it without an answer
 */
export async function POST(request: Request, { params }: RouteContext) {
  const supabase = createSupabaseAdminClient();
  const gate = await requireAdmin(supabase, await requireUser());

  if (!gate.ok) {
    return jsonError(gate.message, gate.status);
  }

  const { requestId } = await params;

  if (!isUuid(requestId)) {
    return jsonError("Message not found", 404);
  }

  const parsed = SupportActionSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Unknown action", 400);
  }

  const input = parsed.data;
  const { data, error } = await supabase
    .from("support_requests")
    .update(
      input.action === "reply"
        ? { status: "answered", reply: input.reply, replied_by: gate.userId, replied_at: new Date().toISOString() }
        : { status: "closed" },
    )
    .eq("id", requestId)
    .select(SUPPORT_SELECT)
    .maybeSingle();

  if (error) {
    console.error("Failed to update support request:", error);
    return jsonError("Could not save the answer", 500);
  }

  if (!data) {
    return jsonError("Message not found", 404);
  }

  const row = data as SupportRow;

  if (input.action === "reply") {
    schedulePush(() =>
      sendPushToUsers(supabase, [row.user_id], {
        title: "Help & support",
        body: "You got an answer to your message",
        tag: `support-${row.id}`,
        url: `/?${SUPPORT_PARAM}=1`,
        kind: "activity",
      }),
    );
  }

  return NextResponse.json({ success: true, data: toSupportRequest(row) });
}
