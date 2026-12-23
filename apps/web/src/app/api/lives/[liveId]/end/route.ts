import { endLive } from "@/lib/live/lives";
import type { UploadedPart } from "@/lib/live/r2";
import { jsonData, loadHostLive } from "@/lib/live/route-helpers";

interface RouteContext {
  params: Promise<{ liveId: string }>;
}

/**
 * ============================================================
 * POST /api/lives/[liveId]/end { parts? } — the host ends it
 * ============================================================
 *
 * → data: { status: "ended" } (also when it had already ended)
 *
 * `parts`: the recording parts the host's browser uploaded
 * (`[]`: its recording failed, so nothing is saved). Missing or
 * malformed: the parts R2 holds are used.
 */

const MAX_PARTS = 10_000;

function readParts(value: unknown): UploadedPart[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_PARTS) return undefined;

  const parts: UploadedPart[] = [];

  for (const item of value as { partNumber?: unknown; etag?: unknown }[]) {
    const { partNumber, etag } = item ?? {};
    if (!Number.isInteger(partNumber) || (partNumber as number) < 1 || (partNumber as number) > MAX_PARTS) return undefined;
    if (typeof etag !== "string" || !etag || etag.length > 200) return undefined;
    parts.push({ partNumber: partNumber as number, etag });
  }

  return parts;
}

export async function POST(request: Request, { params }: RouteContext) {
  const found = await loadHostLive(params);
  if (found.response) return found.response;

  const { live, supabase } = found;

  if (live.status === "live") {
    const body = await request.json().catch(() => null);
    await endLive(supabase, live, { parts: readParts(body?.parts) });
  }

  return jsonData({ status: "ended" });
}
