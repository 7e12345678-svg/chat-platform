import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { fetchPublicHtml, parseMetadata, parsePublicUrl, type LinkPreview } from "@/lib/link-preview";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/** Cached previews are refreshed after a day; failures after an hour. */
const FRESH_MS = 24 * 60 * 60 * 1000;
const FAILED_FRESH_MS = 60 * 60 * 1000;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

interface CacheRow {
  url: string;
  title: string | null;
  description: string | null;
  image_url: string | null;
  site_name: string | null;
  ok: boolean;
  fetched_at: string;
}

function fromRow(row: CacheRow): LinkPreview | null {
  return row.ok && (row.title || row.description)
    ? {
        url: row.url,
        title: row.title,
        description: row.description,
        imageUrl: row.image_url,
        siteName: row.site_name,
      }
    : null;
}

/**
 * ============================================================
 * GET /api/link-preview?url=https://…
 * ============================================================
 *
 * data: { url, title, description, imageUrl, siteName } or null
 * when the page has nothing to show. Results are cached in the
 * link_previews table.
 */
export async function GET(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const raw = new URL(request.url).searchParams.get("url") ?? "";
  const url = raw.length <= 2000 ? parsePublicUrl(raw) : null;

  if (!url) {
    return jsonError("Invalid URL", 400);
  }

  const key = url.toString();
  const supabase = createSupabaseAdminClient();

  const { data: cached } = await supabase
    .from("link_previews")
    .select("url, title, description, image_url, site_name, ok, fetched_at")
    .eq("url", key)
    .maybeSingle();

  if (cached) {
    const row = cached as CacheRow;
    const age = Date.now() - new Date(row.fetched_at).getTime();

    if (age < (row.ok ? FRESH_MS : FAILED_FRESH_MS)) {
      return NextResponse.json({ success: true, data: fromRow(row) });
    }
  }

  // Only real fetches count against the limit.
  const limited = rateLimitResponse("linkPreview", user.id);

  if (limited) {
    return limited;
  }

  const page = await fetchPublicHtml(url).catch(() => null);
  const preview = page ? parseMetadata(page.html, page.url) : null;
  const ok = Boolean(preview && (preview.title || preview.description));

  const { error } = await supabase.from("link_previews").upsert({
    url: key,
    title: preview?.title ?? null,
    description: preview?.description ?? null,
    image_url: preview?.imageUrl ?? null,
    site_name: preview?.siteName ?? null,
    ok,
    fetched_at: new Date().toISOString(),
  });

  if (error) {
    console.error("Failed to cache link preview:", error);
  }

  return NextResponse.json({
    success: true,
    data: ok && preview ? { ...preview, url: key } : null,
  });
}
