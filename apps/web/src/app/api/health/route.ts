import { NextResponse } from "next/server";

import { createSupabaseAdminClient } from "@/lib/supabase/server";

/** Anyone may call this, so the database is asked at most this often. */
const CHECK_EVERY_MS = 10_000;

interface DatabaseCheck {
  ok: boolean;
  ms: number;
}

let lastCheck: { at: number; result: Promise<DatabaseCheck> } | null = null;

async function checkDatabase(): Promise<DatabaseCheck> {
  const started = performance.now();
  const { error } = await createSupabaseAdminClient().from("conversations").select("id").limit(1);

  if (error) {
    console.error("Health check: the database isn't answering:", error.message);
  }

  return { ok: !error, ms: Math.round(performance.now() - started) };
}

/**
 * ============================================================
 * GET /api/health
 * ============================================================
 *
 * ប្រើសម្រាប់ពិនិត្យថា App និង Database កំពុងដំណើរការ
 * និងថាតើវាឆ្លើយតបលឿនប៉ុណ្ណា។ សេវាតាមដាន (ដូចជា UptimeRobot)
 * អាចហៅ address នេះរាល់ 5 នាទី។
 *
 * 200 { status: "ok", databaseMs, region }: databaseMs should be
 * a few ms when `region` is next to the database.
 * 503 when the database doesn't answer.
 */
export async function GET() {
  const now = Date.now();

  if (!lastCheck || now - lastCheck.at > CHECK_EVERY_MS) {
    lastCheck = { at: now, result: checkDatabase() };
  }

  const database = await lastCheck.result;

  return NextResponse.json(
    database.ok
      ? { success: true, data: { status: "ok", databaseMs: database.ms, region: process.env.VERCEL_REGION ?? null } }
      : { success: false, message: "The database isn't answering" },
    { status: database.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
