import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { SUPPORT_SELECT, SupportInputSchema, toSupportRequest, type SupportRow } from "@/lib/support";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/support
 * ============================================================
 *
 * data: SupportRequest[], my own last 20, newest first
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { data, error } = await createSupabaseAdminClient()
    .from("support_requests")
    .select(SUPPORT_SELECT)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    console.error("Failed to load support requests:", error);
    return jsonError("Could not load your messages", 500);
  }

  return NextResponse.json({ success: true, data: ((data ?? []) as SupportRow[]).map(toSupportRequest) });
}

/**
 * ============================================================
 * POST /api/support   Body { topic, message }
 * ============================================================
 *
 * Write to the admins. data: SupportRequest. 201
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const parsed = SupportInputSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid message", 400);
  }

  const limited = rateLimitResponse("support", user.id);

  if (limited) {
    return limited;
  }

  const { data, error } = await createSupabaseAdminClient()
    .from("support_requests")
    .insert({
      user_id: user.id,
      topic: parsed.data.topic,
      message: parsed.data.message,
      user_agent: (request.headers.get("user-agent") ?? "").slice(0, 300) || null,
    })
    .select(SUPPORT_SELECT)
    .single();

  if (error) {
    console.error("Failed to save support request:", error);
    return jsonError("Could not send your message", 500);
  }

  return NextResponse.json({ success: true, data: toSupportRequest(data as SupportRow) }, { status: 201 });
}
