import type { SupabaseClient } from "@supabase/supabase-js";

import { isAllowedFileType, isImageType, toSafeFileName, validateAttachment } from "@/lib/chat/attachments";
import { FILE_BUCKET, IMAGE_BUCKET } from "@/lib/chat/message-api";

/* ============================================================
 * CHAT UPLOADS (server only)
 *
 * Photos and files go from the browser straight to storage:
 * Vercel takes at most 4.5 MB per request, a file may be 10 MB.
 *
 * 1. POST .../uploads gives a link for one new path in the
 *    sender's own folder of the chat
 * 2. the browser PUTs the file there
 * 3. POST .../messages looks at what really arrived
 *    (checkStoredUpload) before it saves the message
 * ============================================================ */

export type ChatBucket = typeof IMAGE_BUCKET | typeof FILE_BUCKET;

/** Where a new attachment goes. */
export function newUploadPlace(
  userId: string,
  conversationId: string,
  file: { name: string; type: string },
): { bucket: ChatBucket; path: string } {
  const safeName = toSafeFileName(file.name);
  // A GIF always ends in .gif: that is how it is known as one
  // later (shown as "GIF", can be saved to My GIFs).
  const name = file.type === "image/gif" && !/\.gif$/i.test(safeName) ? `${safeName}.gif` : safeName;

  return {
    bucket: isImageType(file.type) ? IMAGE_BUCKET : FILE_BUCKET,
    path: `${userId}/${conversationId}/${crypto.randomUUID()}-${name.replace(/\.{2,}/g, ".")}`,
  };
}

/**
 * The real size and type of an uploaded file. Refused when it
 * isn't there; refused and removed when a chat may not have it.
 */
export async function checkStoredUpload(
  supabase: SupabaseClient,
  bucket: ChatBucket,
  path: string,
): Promise<{ ok: true; size: number; type: string } | { ok: false; message: string }> {
  const storage = supabase.storage.from(bucket);
  const { data, error } = await storage.info(path);

  if (error || !data) {
    console.error("An uploaded file could not be found:", error);
    return { ok: false, message: "The upload did not finish. Try again." };
  }

  const size = data.size ?? 0;
  // "text/plain;charset=UTF-8"
  const type = (data.contentType ?? "").split(";")[0].trim().toLowerCase();
  const belongs = bucket === IMAGE_BUCKET ? isImageType(type) : isAllowedFileType(type);
  const problem = !belongs
    ? "This file type is not supported"
    : size === 0
      ? "The upload did not finish. Try again."
      : validateAttachment({ type, size });

  if (problem) {
    const { error: removeError } = await storage.remove([path]);

    if (removeError) {
      console.error("Failed to remove a refused upload:", removeError);
    }

    return { ok: false, message: problem };
  }

  return { ok: true, size, type };
}
