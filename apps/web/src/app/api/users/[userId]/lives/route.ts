import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { liveReady } from "@/lib/live/config";
import { canWatchLive, isMissingLiveTable, LIVE_SELECT, type ApiLiveRecording, type LiveRow } from "@/lib/live/lives";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ userId: string }>;
}

/**
 * ============================================================
 * GET /api/users/[userId]/lives — a profile's saved lives
 * ============================================================
 *
 * → data: ApiLiveRecording[] — newest first, only those still
 *   kept (30 days). Empty for anyone who isn't the host or a
 *   friend now, and before Live is set up.
 */

const MAX_RECORDINGS = 50;

function toApiRecording(row: LiveRow): ApiLiveRecording {
  return {
    id: row.id,
    title: row.title,
    startedAt: row.started_at,
    durationMs: row.duration_ms ?? 0,
    expiresAt: row.expires_at ?? row.started_at,
    mime: row.recording_mime ?? "video/mp4",
  };
}

export async function GET(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return NextResponse.json({ success: false, message: "Authentication required" }, { status: 401 });
  }

  const { userId } = await params;
  const empty = NextResponse.json({ success: true, data: [] });

  if (!liveReady() || !isUuid(userId)) {
    return empty;
  }

  const supabase = createSupabaseAdminClient();

  try {
    if (!(await canWatchLive(supabase, user.id, userId))) {
      return empty;
    }

    const { data, error } = await supabase
      .from("lives")
      .select(LIVE_SELECT)
      .eq("host_id", userId)
      .eq("status", "ended")
      .eq("recording_status", "ready")
      .gt("expires_at", new Date().toISOString())
      .order("started_at", { ascending: false })
      .limit(MAX_RECORDINGS);

    if (error) {
      if (isMissingLiveTable(error)) return empty;
      throw new Error(error.message);
    }

    return NextResponse.json({ success: true, data: ((data ?? []) as LiveRow[]).map(toApiRecording) });
  } catch (error) {
    console.error("Failed to load live videos:", error);
    return NextResponse.json({ success: false, message: "Failed to load live videos" }, { status: 500 });
  }
}
