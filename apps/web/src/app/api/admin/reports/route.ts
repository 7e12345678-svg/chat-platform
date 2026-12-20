import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { REPORT_SELECT, requireAdmin, toAdminReports } from "@/lib/moderation";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/admin/reports?status=open|resolved|dismissed
 * ============================================================
 *
 * Admins only. Newest first, at most 100. data: AdminReport[]
 */
export async function GET(request: Request) {
  const supabase = createSupabaseAdminClient();
  const gate = await requireAdmin(supabase, await requireUser());

  if (!gate.ok) {
    return jsonError(gate.message, gate.status);
  }

  const requested = new URL(request.url).searchParams.get("status") ?? "open";
  const status = ["open", "resolved", "dismissed"].includes(requested) ? requested : "open";

  const { data, error } = await supabase
    .from("reports")
    .select(REPORT_SELECT)
    .eq("status", status)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    console.error("Failed to load reports:", error);
    return jsonError("Failed to load reports", 500);
  }

  return NextResponse.json({
    success: true,
    data: await toAdminReports(supabase, (data ?? []) as Parameters<typeof toAdminReports>[1]),
  });
}
