import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { runAfterResponse } from "@/lib/background";
import { PerformanceReportSchema } from "@/lib/performance-schemas";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const CLEAN_EVERY_MS = 60 * 60 * 1000;

/** The migration with the table hasn't been run yet. */
const MISSING_TABLE = new Set(["PGRST205", "42P01"]);

let lastCleaned = 0;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/performance
 * ============================================================
 *
 * How fast this visit was (components/app/PerformanceReporter.tsx).
 * Saved without the user's id. 204, nothing to read back.
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("performance", user.id);

  if (limited) {
    return limited;
  }

  const parsed = PerformanceReportSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError("Invalid measurements", 400);
  }

  const { device, samples } = parsed.data;
  const supabase = createSupabaseAdminClient();

  const { error } = await supabase.from("performance_samples").insert(
    samples.map(({ metric, target, value }) => {
      // CLS is a small number (0.05); the rest are milliseconds.
      const digits = metric === "CLS" ? 10_000 : 10;
      return { device, metric, target, value: Math.round(value * digits) / digits };
    }),
  );

  if (error && !MISSING_TABLE.has(error.code)) {
    console.error("Failed to save measurements:", error);
  }

  const now = Date.now();

  if (!error && now - lastCleaned > CLEAN_EVERY_MS) {
    lastCleaned = now;
    runAfterResponse("Removing old measurements", async () => {
      await supabase.from("performance_samples").delete().lt("created_at", new Date(now - KEEP_MS).toISOString());
    });
  }

  return new NextResponse(null, { status: 204 });
}
