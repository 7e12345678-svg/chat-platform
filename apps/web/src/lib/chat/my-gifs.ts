import type { SupabaseClient } from "@supabase/supabase-js";

import { IMAGE_BUCKET } from "@/lib/chat/message-api";
import { isUuid } from "@/lib/profiles/profile";
import { signUrls } from "@/lib/signed-urls";

/* ============================================================
 * MY GIFS
 *
 * GIFs a person made or saved, kept in the private
 * message-images bucket under <userId>/gifs/<id>.gif. Only the
 * owner sees the collection. Sending one copies it into the
 * chat's folder, so deleting it here never breaks a message.
 * ============================================================ */

export const MAX_MY_GIFS = 60;

export interface MyGif {
  id: string;
  url: string;
}

export const myGifFolder = (userId: string) => `${userId}/gifs`;
export const myGifPath = (userId: string, id: string) => `${myGifFolder(userId)}/${id}.gif`;

export function isMyGifId(value: unknown): value is string {
  return isUuid(value);
}

/** Ids of my GIFs, newest first. */
export async function listMyGifIds(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ ok: true; ids: string[] } | { ok: false }> {
  const { data, error } = await supabase.storage.from(IMAGE_BUCKET).list(myGifFolder(userId), {
    limit: 100,
    sortBy: { column: "created_at", order: "desc" },
  });

  if (error) {
    console.error("Failed to list GIFs:", error);
    return { ok: false };
  }

  const ids = (data ?? [])
    .map((item) => item.name.replace(/\.gif$/i, ""))
    .filter((id) => isMyGifId(id));

  return { ok: true, ids };
}

/** The GIFs with URLs that work for a while; ones that are gone are left out. */
export async function signMyGifs(supabase: SupabaseClient, userId: string, ids: string[]): Promise<MyGif[]> {
  const urls = await signUrls(
    supabase,
    IMAGE_BUCKET,
    ids.map((id) => myGifPath(userId, id)),
  );

  return ids.flatMap((id) => {
    const url = urls.get(myGifPath(userId, id));
    return url ? [{ id, url }] : [];
  });
}
