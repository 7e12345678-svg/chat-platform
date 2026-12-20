import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { isAllowedGifUrl } from "@/lib/chat/rich";
import { rateLimitResponse } from "@/lib/rate-limit";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

interface TenorResult {
  id?: string;
  content_description?: string;
  media_formats?: Record<string, { url?: string; dims?: number[] }>;
}

/**
 * ============================================================
 * GET /api/gifs?q=cats      (empty q = trending)
 * ============================================================
 *
 * Proxies Tenor search so the API key stays on the server.
 * data: { enabled, results: [{ id, url, previewUrl, title }] }
 * enabled is false when TENOR_API_KEY is not set.
 */
export async function GET(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const key = process.env.TENOR_API_KEY;

  if (!key) {
    return NextResponse.json({ success: true, data: { enabled: false, results: [] } });
  }

  const limited = rateLimitResponse("search", user.id);

  if (limited) {
    return limited;
  }

  const query = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 50);
  const params = new URLSearchParams({
    key,
    client_key: "chat-platform",
    limit: "24",
    media_filter: "gif,tinygif",
    contentfilter: "medium",
  });

  if (query) {
    params.set("q", query);
  }

  const endpoint = `https://tenor.googleapis.com/v2/${query ? "search" : "featured"}?${params}`;

  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(5000) });

    if (!response.ok) {
      console.error("Tenor request failed:", response.status);
      return jsonError("GIF search is unavailable", 502);
    }

    const body = (await response.json()) as { results?: TenorResult[] };

    const results = (body.results ?? [])
      .map((item) => ({
        id: String(item.id ?? ""),
        url: item.media_formats?.gif?.url ?? "",
        previewUrl: item.media_formats?.tinygif?.url ?? item.media_formats?.gif?.url ?? "",
        title: (item.content_description ?? "").slice(0, 100),
      }))
      .filter((item) => item.id && isAllowedGifUrl(item.url) && isAllowedGifUrl(item.previewUrl));

    return NextResponse.json({ success: true, data: { enabled: true, results } });
  } catch (error) {
    console.error("Tenor request failed:", error);
    return jsonError("GIF search is unavailable", 502);
  }
}
