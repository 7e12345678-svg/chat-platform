import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { DASHBOARD_RANGES, type DashboardOverview } from "@/lib/dashboard";
import { requireAdmin } from "@/lib/moderation";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** The function from the migration isn't there. */
const MISSING_FUNCTION = new Set(["PGRST202", "42883"]);

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/admin/dashboard?days=7|30|90&tz=Asia/Phnom_Penh
 * ============================================================
 *
 * Admins only. How much the app is used, counted in the
 * database (days start at midnight in tz).
 * data: DashboardOverview
 */
export async function GET(request: Request) {
  const supabase = createSupabaseAdminClient();
  const gate = await requireAdmin(supabase, await requireUser());

  if (!gate.ok) {
    return jsonError(gate.message, gate.status);
  }

  const params = new URL(request.url).searchParams;
  const days = DASHBOARD_RANGES.find((range) => String(range) === params.get("days")) ?? 30;

  const [counts, speed] = await Promise.all([
    supabase.rpc("admin_dashboard", { p_days: days, p_time_zone: params.get("tz") || "UTC" }),
    supabase.rpc("performance_summary", { p_since: new Date(Date.now() - WEEK_MS).toISOString(), p_device: null }),
  ]);

  if (counts.error) {
    if (MISSING_FUNCTION.has(counts.error.code)) {
      return jsonError("Run the newest database migration first", 503);
    }

    console.error("Failed to load the dashboard:", counts.error);
    return jsonError("Failed to load the dashboard", 500);
  }

  if (speed.error) {
    // The rest is still worth showing.
    console.error("Failed to load measurements:", speed.error);
  }

  const shows = ((speed.data ?? []) as { metric: string; target: string; samples: number; p75: number }[]).find(
    (row) => row.metric === "LCP" && row.target === "/",
  );

  const overview: DashboardOverview = {
    ...(counts.data as Omit<DashboardOverview, "speed">),
    speed: shows ? { value: Math.round(shows.p75), samples: Number(shows.samples) } : null,
  };

  return NextResponse.json({ success: true, data: overview });
}
