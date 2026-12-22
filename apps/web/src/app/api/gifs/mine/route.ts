import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { requireUser } from "@/lib/auth/requireUser";
import { isGifBytes } from "@/lib/chat/gif-maker";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { IMAGE_BUCKET } from "@/lib/chat/message-api";
import { MAX_MY_GIFS, listMyGifIds, myGifPath, signMyGifs } from "@/lib/chat/my-gifs";
import { isAllowedGifUrl, isGifMessagePath } from "@/lib/chat/rich";
import { isUuid } from "@/lib/profiles/profile";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const MAX_GIF_BYTES = 5 * 1024 * 1024;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/gifs/mine
 * ============================================================
 *
 * The GIFs I made or saved, newest first.
 * data: { gifs: [{ id, url }] }
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const supabase = createSupabaseAdminClient();
  const listed = await listMyGifIds(supabase, user.id);

  if (!listed.ok) {
    return jsonError("Could not load your GIFs", 500);
  }

  return NextResponse.json({ success: true, data: { gifs: await signMyGifs(supabase, user.id, listed.ids) } });
}

/** Room for one more? null when there is, else the error response. */
async function checkRoom(supabase: SupabaseClient, userId: string) {
  const listed = await listMyGifIds(supabase, userId);

  if (!listed.ok) {
    return jsonError("Could not save the GIF", 500);
  }

  if (listed.ids.length >= MAX_MY_GIFS) {
    return jsonError(`You can keep up to ${MAX_MY_GIFS} GIFs. Delete one first.`, 400);
  }

  return null;
}

async function created(supabase: SupabaseClient, userId: string, id: string) {
  const [gif] = await signMyGifs(supabase, userId, [id]);
  return NextResponse.json({ success: true, data: { gif: gif ?? { id, url: "" } } }, { status: 201 });
}

/**
 * ============================================================
 * POST /api/gifs/mine
 * ============================================================
 *
 * - multipart { file }   a GIF made in the browser
 * - JSON { messageId }   save a GIF someone sent in a chat I'm in
 *
 * data: { gif: { id, url } }
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("upload", user.id);

  if (limited) {
    return limited;
  }

  const supabase = createSupabaseAdminClient();
  const isJson = (request.headers.get("content-type") ?? "").includes("application/json");

  if (isJson) {
    return saveFromMessage(supabase, user.id, await request.json().catch(() => null));
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");

  if (!(file instanceof File)) {
    return jsonError("GIF file is required", 400);
  }

  if (file.type !== "image/gif" || file.size > MAX_GIF_BYTES) {
    return jsonError(file.type !== "image/gif" ? "Only GIF files can be saved" : "GIF file is too large", 400);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());

  if (!isGifBytes(bytes)) {
    return jsonError("Only GIF files can be saved", 400);
  }

  const full = await checkRoom(supabase, user.id);

  if (full) {
    return full;
  }

  const id = crypto.randomUUID();
  const { error } = await supabase.storage
    .from(IMAGE_BUCKET)
    .upload(myGifPath(user.id, id), bytes, { contentType: "image/gif", upsert: false });

  if (error) {
    console.error("Failed to save GIF:", error);
    return jsonError("Could not save the GIF", 500);
  }

  return created(supabase, user.id, id);
}

async function saveFromMessage(supabase: SupabaseClient, userId: string, body: { messageId?: unknown } | null) {
  const messageId = body?.messageId;

  if (!isUuid(messageId)) {
    return jsonError("Invalid message", 400);
  }

  const { data: message, error } = await supabase
    .from("messages")
    .select("id, conversation_id, image_url, gif_url, deleted_at")
    .eq("id", messageId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load message:", error);
    return jsonError("Could not save the GIF", 500);
  }

  if (!message || message.deleted_at) {
    return jsonError("GIF not found", 404);
  }

  const membership = await checkConversationMembership(supabase, message.conversation_id, userId);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const fromStorage = isGifMessagePath(message.image_url);
  const fromTenor = !fromStorage && isAllowedGifUrl(message.gif_url);

  if (!fromStorage && !fromTenor) {
    return jsonError("This message has no GIF", 400);
  }

  const full = await checkRoom(supabase, userId);

  if (full) {
    return full;
  }

  const id = crypto.randomUUID();
  const bucket = supabase.storage.from(IMAGE_BUCKET);

  if (fromTenor) {
    const bytes = await downloadTenorGif(message.gif_url as string);

    if (!bytes) {
      return jsonError("Could not get this GIF. Try again later.", 502);
    }

    const { error: uploadError } = await bucket.upload(myGifPath(userId, id), bytes, {
      contentType: "image/gif",
      upsert: false,
    });

    if (uploadError) {
      console.error("Failed to save GIF:", uploadError);
      return jsonError("Could not save the GIF", 500);
    }

    return created(supabase, userId, id);
  }

  const { error: copyError } = await bucket.copy(message.image_url as string, myGifPath(userId, id));

  if (copyError) {
    console.error("Failed to copy GIF:", copyError);
    return jsonError("Could not save the GIF", 500);
  }

  return created(supabase, userId, id);
}

/**
 * A Tenor GIF's bytes, or null. Only Tenor's media hosts are
 * asked (checked again here), redirects are refused so the
 * request can't be sent anywhere else, and the answer must be a
 * real GIF within the upload limit.
 */
async function downloadTenorGif(url: string): Promise<Uint8Array | null> {
  if (!isAllowedGifUrl(url)) {
    return null;
  }

  try {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8000) });

    if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_GIF_BYTES) {
      return null;
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length <= MAX_GIF_BYTES && isGifBytes(bytes) ? bytes : null;
  } catch (error) {
    console.error("Failed to download Tenor GIF:", error);
    return null;
  }
}
