import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { requireAdmin } from "@/lib/moderation";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import {
  SUPPORT_SELECT,
  SUPPORT_STATUSES,
  toSupportRequest,
  type AdminSupportRequest,
  type SupportRow,
} from "@/lib/support";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/admin/support?status=open|answered|closed
 * ============================================================
 *
 * Admins only. Newest first, at most 100. data: AdminSupportRequest[]
 */
export async function GET(request: Request) {
  const supabase = createSupabaseAdminClient();
  const gate = await requireAdmin(supabase, await requireUser());

  if (!gate.ok) {
    return jsonError(gate.message, gate.status);
  }

  const requested = new URL(request.url).searchParams.get("status");
  const status = SUPPORT_STATUSES.find(({ id }) => id === requested)?.id ?? "open";

  const { data, error } = await supabase
    .from("support_requests")
    .select(SUPPORT_SELECT)
    .eq("status", status)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    console.error("Failed to load support requests:", error);
    return jsonError("Could not load the messages", 500);
  }

  const rows = (data ?? []) as SupportRow[];
  const { data: people, error: peopleError } = rows.length
    ? await supabase
        .from("profiles")
        .select("id, username, display_name")
        .in("id", [...new Set(rows.map((row) => row.user_id))])
    : { data: [], error: null };

  if (peopleError) {
    console.error("Failed to load who wrote to support:", peopleError);
  }

  const byId = new Map(
    ((people ?? []) as { id: string; username: string; display_name: string | null }[]).map((row) => [row.id, row]),
  );

  return NextResponse.json({
    success: true,
    data: rows.map((row): AdminSupportRequest => {
      const person = byId.get(row.user_id);

      return {
        ...toSupportRequest(row),
        user: person ? { name: person.display_name || person.username, username: person.username } : null,
        userAgent: row.user_agent,
      };
    }),
  });
}
