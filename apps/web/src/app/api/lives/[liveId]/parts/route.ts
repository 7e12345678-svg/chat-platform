import { signUploadPart } from "@/lib/live/r2";
import { MAX_RECORDING_PARTS } from "@/lib/live/shared";
import { jsonData, jsonError, LIVE_ENDED, loadHostLive } from "@/lib/live/route-helpers";

interface RouteContext {
  params: Promise<{ liveId: string }>;
}

/**
 * ============================================================
 * POST /api/lives/[liveId]/parts { partNumber } — the host
 * ============================================================
 *
 * → data: { url } — a 15-minute link the host's browser PUTs
 *   one 8 MiB part of the recording to (straight to R2).
 */

const MAX_PART_NUMBER = MAX_RECORDING_PARTS;

export async function POST(request: Request, { params }: RouteContext) {
  const found = await loadHostLive(params, { limit: "livePart" });
  if (found.response) return found.response;

  const { live } = found;
  const body = await request.json().catch(() => null);
  const partNumber = body?.partNumber;

  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PART_NUMBER) {
    return jsonError("Invalid part number", 400);
  }

  if (live.status !== "live") {
    return jsonError(LIVE_ENDED, 410);
  }

  if (live.recording_status !== "recording" || !live.recording_key || !live.recording_upload_id) {
    return jsonError("This live isn't being saved", 409);
  }

  try {
    return jsonData({ url: await signUploadPart(live.recording_key, live.recording_upload_id, partNumber) });
  } catch (error) {
    console.error("Failed to sign a live recording part:", error);
    return jsonError("Failed to save the live", 500);
  }
}
