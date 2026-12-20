import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { requireAdmin } from "@/lib/moderation";
import { DEVICES, type Device, type PerformanceOverview, type VitalSummary } from "@/lib/performance";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** The function from the migration isn't there. */
const MISSING_FUNCTION = new Set(["PGRST202", "42883"]);
/** What people notice first, first. */
const VITALS: VitalSummary["metric"][] = ["LCP", "INP", "CLS", "FCP", "TTFB"];

interface SummaryRow {
  metric: string;
  target: string;
  samples: number;
  p50: number;
  p75: number;
  p95: number;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/admin/performance?device=phone|computer
 * ============================================================
 *
 * Admins only. How fast the app was in the last 7 days, for
 * everyone or one kind of device. data: PerformanceOverview
 */
export async function GET(request: Request) {
  const supabase = createSupabaseAdminClient();
  const gate = await requireAdmin(supabase, await requireUser());

  if (!gate.ok) {
    return jsonError(gate.message, gate.status);
  }

  const requested = new URL(request.url).searchParams.get("device");
  const device = DEVICES.includes(requested as Device) ? requested : null;

  const { data, error } = await supabase.rpc("performance_summary", {
    p_since: new Date(Date.now() - WEEK_MS).toISOString(),
    p_device: device,
  });

  if (error) {
    if (MISSING_FUNCTION.has(error.code)) {
      return jsonError("Run the newest database migration first", 503);
    }

    console.error("Failed to load measurements:", error);
    return jsonError("Failed to load measurements", 500);
  }

  const rows = (data ?? []) as SummaryRow[];

  const overview: PerformanceOverview = {
    vitals: VITALS.flatMap((metric) => {
      const row = rows.find((item) => item.metric === metric && item.target === "/");
      return row ? [{ metric, samples: Number(row.samples), p75: metric === "CLS" ? Math.round(row.p75 * 1000) / 1000 : Math.round(row.p75) }] : [];
    }),
    routes: rows
      .filter((row) => row.metric === "api")
      .sort((a, b) => b.p75 - a.p75)
      .map((row) => ({
        target: row.target,
        samples: Number(row.samples),
        p50: Math.round(row.p50),
        p75: Math.round(row.p75),
        p95: Math.round(row.p95),
      })),
  };

  return NextResponse.json({ success: true, data: overview });
}
