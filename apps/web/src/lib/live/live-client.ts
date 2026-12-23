/* ============================================================
 * Talking to the live routes from the browser.
 * ============================================================ */

export interface LiveResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  /** The server's reason (English; the screens translate it). */
  message: string | null;
}

export const NETWORK_ERROR = "Network error. Please try again.";

export async function liveRequest<T = unknown>(
  fetcher: typeof fetch,
  url: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  body?: unknown,
): Promise<LiveResult<T>> {
  try {
    const response = await fetcher(url, {
      method,
      cache: "no-store",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const result = (await response.json().catch(() => null)) as { success?: boolean; data?: T; message?: string } | null;

    return {
      ok: response.ok && result?.success !== false,
      status: response.status,
      data: result?.data ?? null,
      message: response.ok ? null : (result?.message ?? NETWORK_ERROR),
    };
  } catch {
    return { ok: false, status: 0, data: null, message: NETWORK_ERROR };
  }
}
