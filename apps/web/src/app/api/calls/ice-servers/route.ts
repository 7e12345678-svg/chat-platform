import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { getIceServers } from "@/lib/calls/call-controller";
import { getTurnIceServers } from "@/lib/calls/turn";

/**
 * ============================================================
 * GET /api/calls/ice-servers
 * ============================================================
 *
 * Where calls look for a way through: STUN, plus Cloudflare TURN
 * relays (with credentials that work for hours) when configured.
 * data: { iceServers, relay }   relay = TURN credentials included
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return NextResponse.json({ success: false, message: "Authentication required" }, { status: 401 });
  }

  const turn = await getTurnIceServers();

  return NextResponse.json(
    {
      success: true,
      data: turn ? { iceServers: turn, relay: true } : { iceServers: getIceServers(), relay: false },
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
