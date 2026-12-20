import type { SupabaseClient } from "@supabase/supabase-js";

import { cachedMany } from "@/lib/cache";

/* ============================================================
 * SIGNED URLS
 *
 * Private photos and files are served with URLs that stop
 * working after a while. The same URL is handed out again for an
 * hour, so browsers reuse a photo they already have instead of
 * downloading it again under a new address.
 *
 * A URL works for anyone who has it: check that the viewer may
 * see the file before asking for one.
 * ============================================================ */

const REUSE_SECONDS = 60 * 60;
/** Long enough that a URL handed out always has an hour left. */
const VALID_SECONDS = 2 * 60 * 60;

/** Signed URLs by path. Files that are gone are left out. */
export async function signUrls(
  supabase: SupabaseClient,
  bucket: string,
  paths: string[],
): Promise<Map<string, string>> {
  if (paths.length === 0) {
    return new Map();
  }

  const prefix = `url:${bucket}/`;
  const urls = await cachedMany<string>(
    paths.map((path) => prefix + path),
    REUSE_SECONDS,
    async (missing) => {
      const { data, error } = await supabase.storage.from(bucket).createSignedUrls(
        missing.map((key) => key.slice(prefix.length)),
        VALID_SECONDS,
      );

      if (error) {
        console.error(`Failed to sign ${bucket} URLs:`, error);
        return new Map();
      }

      return new Map(
        (data ?? []).flatMap((item) =>
          item.path && item.signedUrl ? [[prefix + item.path, item.signedUrl] as const] : [],
        ),
      );
    },
  );

  return new Map([...urls].map(([key, url]) => [key.slice(prefix.length), url]));
}

/** The same URL, saved to disk as `fileName` instead of opened. */
export function asDownload(url: string, fileName: string): string {
  return `${url}&download=${encodeURIComponent(fileName)}`;
}
