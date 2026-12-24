import { NextResponse } from "next/server";
import { LOCATION_PREVIEW, readLocation, type MessageLocation } from "@/lib/chat/location";
import { rateLimitResponse } from "@/lib/rate-limit";

import { requireUser } from "@/lib/auth/requireUser";
import { runAfterResponse } from "@/lib/background";
import { isAllowedFileType, MAX_FILE_SIZE_BYTES } from "@/lib/chat/attachments";
import { checkBlockedInDirect } from "@/lib/chat/blocks";
import { prepareForward, type ForwardFields } from "@/lib/chat/forward";
import { resolveMentions } from "@/lib/chat/mentions";
import { isAllowedGifUrl, isAllowedSticker } from "@/lib/chat/rich";
import {
  FILE_BUCKET,
  IMAGE_BUCKET,
  MESSAGE_SELECT,
  toApiMessages,
  type MessageRow,
} from "@/lib/chat/message-api";
import {
  checkConversationMembership,
  membershipErrorResponse,
  updateLastRead,
} from "@/lib/chat/membership";
import { replyAsCompanion } from "@/lib/companion/reply";
import { checkCompanionMessage } from "@/lib/companion/rules";
import { isCompanionChat } from "@/lib/companion/shared";
import { checkStoredUpload } from "@/lib/chat/uploads";
import { isUuid } from "@/lib/profiles/profile";
import { notifyNewMessage, previewForPush, schedulePush } from "@/lib/push";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/**
 * ============================================================
 * MESSAGES API
 * ============================================================
 *
 * GET    /api/conversations/[conversationId]/messages
 * POST   /api/conversations/[conversationId]/messages
 * PATCH  /api/conversations/[conversationId]/messages
 * DELETE /api/conversations/[conversationId]/messages
 *
 * The admin client bypasses RLS, so every handler checks that
 * the signed-in user is a member of the conversation.
 * ============================================================
 */

interface RouteContext {
  params: Promise<{
    conversationId: string;
  }>;
}

type AdminClient = ReturnType<typeof createSupabaseAdminClient>;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

type FoundConversation =
  | { ok: true; directKey: string | null }
  /** 404 when the conversation does not exist, 500 on error. */
  | { ok: false; response: NextResponse };

async function findConversation(
  supabase: AdminClient,
  conversationId: string,
): Promise<FoundConversation> {
  const { data, error } = await supabase
    .from("conversations")
    .select("id, direct_key")
    .eq("id", conversationId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load conversation:", error);
    return { ok: false, response: jsonError("Failed to load conversation", 500) };
  }

  if (!data) {
    return { ok: false, response: jsonError("Conversation not found", 404) };
  }

  return { ok: true, directKey: (data.direct_key as string | null) ?? null };
}

/**
 * ============================================================
 * GET: all messages of the conversation, oldest first.
 * ============================================================
 */
/** Messages per page when loading history. */
const PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const MAX_IDS = 50;

/**
 * GET /api/conversations/[conversationId]/messages
 *
 *   (no params)        newest page + pinned messages
 *   ?before=<ISO time> the page of older messages before it
 *   ?limit=<n>         page size (default 50, max 100)
 *   ?ids=a,b,c         just these messages (realtime refresh)
 *
 * data is oldest → newest; hasMore says older messages exist.
 */
export async function GET(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { conversationId } = await params;
  const supabase = createSupabaseAdminClient();

  // Both checks at once: one round trip instead of two.
  const [conversation, membership] = await Promise.all([
    findConversation(supabase, conversationId),
    checkConversationMembership(supabase, conversationId, user.id),
  ]);

  if (!conversation.ok) {
    return conversation.response;
  }

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const searchParams = new URL(request.url).searchParams;

  /* ---------- specific messages ---------- */

  const idsParam = searchParams.get("ids");

  if (idsParam !== null) {
    const ids = idsParam.split(",").filter(isUuid).slice(0, MAX_IDS);

    if (ids.length === 0) {
      return NextResponse.json({ success: true, data: [], hasMore: false });
    }

    const { data, error } = await supabase
      .from("messages")
      .select(MESSAGE_SELECT)
      .eq("conversation_id", conversationId)
      .in("id", ids)
      .order("created_at", { ascending: true });

    if (error) {
      console.error("Failed to load messages:", error);
      return jsonError("Failed to load messages", 500);
    }

    const messages = await toApiMessages(supabase, (data ?? []) as MessageRow[], user.id);

    return NextResponse.json({ success: true, data: messages, hasMore: false });
  }

  /* ---------- one page, newest first from the database ---------- */

  const before = searchParams.get("before");
  const requestedLimit = Number(searchParams.get("limit"));
  const limit =
    Number.isInteger(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, MAX_PAGE_SIZE)
      : PAGE_SIZE;

  if (before !== null && Number.isNaN(Date.parse(before))) {
    return jsonError("Invalid before", 400);
  }

  let pageQuery = supabase
    .from("messages")
    .select(MESSAGE_SELECT)
    .eq("conversation_id", conversationId);

  if (before !== null) {
    pageQuery = pageQuery.lt("created_at", new Date(before).toISOString());
  }

  // The first page also brings the pinned messages: both queries at once.
  const [pageResult, pinnedResult] = await Promise.all([
    pageQuery.order("created_at", { ascending: false }).limit(limit + 1),
    before === null
      ? supabase
          .from("messages")
          .select(MESSAGE_SELECT)
          .eq("conversation_id", conversationId)
          .not("pinned_at", "is", null)
          .is("deleted_at", null)
          .order("pinned_at", { ascending: false })
          .limit(20)
      : null,
  ]);

  if (pageResult.error) {
    console.error("Failed to load messages:", pageResult.error);
    return jsonError("Failed to load messages", 500);
  }

  if (pinnedResult?.error) {
    console.error("Failed to load pinned messages:", pinnedResult.error);
  }

  const rows = (pageResult.data ?? []) as MessageRow[];
  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit).reverse();
  const pinnedRows = pinnedResult && !pinnedResult.error ? ((pinnedResult.data ?? []) as MessageRow[]) : null;

  const [messages, pinned] = await Promise.all([
    toApiMessages(supabase, pageRows, user.id),
    pinnedRows ? toApiMessages(supabase, pinnedRows, user.id) : undefined,
  ]);

  return NextResponse.json({
    success: true,
    data: messages,
    hasMore,
    ...(pinned ? { pinned } : {}),
  });
}

/**
 * ============================================================
 * PATCH
 * ============================================================
 *
 * Body { messageIds, content }  → edit my own message
 * Body { messageIds, status? }  → mark others' messages as
 *                                 "delivered" or "read" (default)
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { conversationId } = await params;
  const body = await request.json().catch(() => null);

  const messageIds: string[] = Array.isArray(body?.messageIds)
    ? body.messageIds.filter(
        (id: unknown): id is string =>
          typeof id === "string" && id.trim().length > 0,
      )
    : [];

  if (messageIds.length === 0) {
    return jsonError("messageIds are required", 400);
  }

  const content =
    typeof body?.content === "string" ? body.content.trim() : null;

  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(
    supabase,
    conversationId,
    user.id,
  );

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  /* ---------- edit ---------- */

  if (content !== null) {
    if (!content) {
      return jsonError("Message content is required", 400);
    }

    // Mentions follow the edited text.
    const mentions = await resolveMentions(supabase, conversationId, content, user.id);

    const { data, error } = await supabase
      .from("messages")
      .update({ content, mentions, updated_at: new Date().toISOString() })
      .eq("conversation_id", conversationId)
      .in("id", messageIds)
      .eq("sender_id", user.id)
      .is("deleted_at", null)
      // Stickers, GIFs and polls cannot be edited.
      .is("sticker", null)
      .is("gif_url", null)
      .is("location", null)
      .eq("has_poll", false)
      .is("call_info", null)
      .select("id, conversation_id, sender_id, content, status, created_at, updated_at");

    if (error) {
      console.error("Failed to edit message:", error);
      return jsonError("Failed to edit message", 500);
    }

    return NextResponse.json({ success: true, data });
  }

  /* ---------- delivered / read ---------- */

  const requestedStatus = body?.status === "delivered" ? "delivered" : "read";

  const [{ data, error }, lastRead] = await Promise.all([
    supabase
      .from("messages")
      .update({ status: requestedStatus, updated_at: new Date().toISOString() })
      .eq("conversation_id", conversationId)
      .in("id", messageIds)
      .neq("sender_id", user.id)
      .in(
        "status",
        requestedStatus === "delivered" ? ["sent"] : ["sent", "delivered"],
      )
      .select("id, conversation_id, sender_id, content, status, created_at, updated_at"),
    // Reading messages also moves my last read time.
    requestedStatus === "read"
      ? updateLastRead(supabase, conversationId, user.id)
      : null,
  ]);

  if (error) {
    console.error("Failed to update message status:", error);
    return jsonError("Failed to update message status", 500);
  }

  if (lastRead?.error) {
    console.error("Failed to update the last read time:", lastRead.error);
  }

  return NextResponse.json({ success: true, data });
}

/* ---------- the same message, sent again ---------- */

/** Postgres: there is a row with this id already. */
const UNIQUE_VIOLATION = "23505";

async function findMessage(supabase: AdminClient, id: string): Promise<MessageRow | null> {
  const { data, error } = await supabase.from("messages").select(MESSAGE_SELECT).eq("id", id).maybeSingle();

  if (error) {
    // Not needed to be safe: the database takes each id only once.
    console.error("Failed to look for a message that was sent before:", error);
  }

  return (data as MessageRow | null) ?? null;
}

/** Sent twice at the same moment: the message the other request just saved. */
async function findIfTaken(supabase: AdminClient, id: string | undefined, error: { code?: string } | null) {
  return id && error?.code === UNIQUE_VIOLATION ? findMessage(supabase, id) : null;
}

/** It was saved before and only the answer got lost: answer again, do nothing else. */
async function answerAgain(supabase: AdminClient, saved: MessageRow, conversationId: string, userId: string) {
  if (saved.sender_id !== userId || saved.conversation_id !== conversationId) {
    return jsonError("Failed to save message", 409);
  }

  const [message] = await toApiMessages(supabase, [saved], userId);

  return NextResponse.json({ success: true, data: message });
}

/**
 * ============================================================
 * POST: send a message
 * ============================================================
 *
 * Body {
 *   id?: string,                        a new UUID, made by the app
 *   text?: string,
 *   imagePath?: string,                 from POST .../uploads
 *   file?: { path, name, size, type },  from POST .../uploads
 *   replyToId?: string
 * }
 *
 * The app sends a message again with the same id when it got no
 * answer: it is saved, and others are notified, only once.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("sendMessage", user.id);

  if (limited) {
    return limited;
  }

  const { conversationId } = await params;
  const body = await request.json().catch(() => null);
  const id: unknown = body?.id;

  if (id !== undefined && !isUuid(id)) {
    return jsonError("Invalid message id", 400);
  }

  const supabase = createSupabaseAdminClient();

  // All checks at once: one round trip.
  const [conversation, membership, savedBefore] = await Promise.all([
    findConversation(supabase, conversationId),
    checkConversationMembership(supabase, conversationId, user.id),
    id ? findMessage(supabase, id) : null,
  ]);

  if (!conversation.ok) {
    return conversation.response;
  }

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  if (savedBefore) {
    return answerAgain(supabase, savedBefore, conversationId, user.id);
  }

  /* ---------- to the AI: text and stickers, so many a day ---------- */

  const toCompanion = isCompanionChat(conversation.directKey)
    ? await checkCompanionMessage(supabase, conversationId, user.id, body)
    : null;

  if (toCompanion && !toCompanion.ok) {
    return jsonError(toCompanion.message, toCompanion.status);
  }

  /* ---------- forward: copy another message ---------- */

  const forwardFromId = body?.forwardFromId;

  if (forwardFromId !== undefined && forwardFromId !== null) {
    if (!isUuid(forwardFromId)) {
      return jsonError("Invalid message to forward", 400);
    }

    return createForwardedMessage(supabase, conversationId, user.id, forwardFromId, id);
  }

  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const imagePath =
    typeof body?.imagePath === "string" ? body.imagePath.trim() : "";
  const file = body?.file as
    | { path?: unknown; name?: unknown; size?: unknown; type?: unknown }
    | undefined;
  const replyToId = body?.replyToId;
  const voiceDurationMs = body?.voiceDurationMs;
  const sticker = body?.sticker;
  const gifUrl = body?.gifUrl;
  const locationInput = body?.location;

  /* ---------- sticker / GIF / location: on their own, no text ---------- */

  let richFields: { content: string; sticker?: string; gif_url?: string; location?: MessageLocation } | null = null;

  if (sticker !== undefined && sticker !== null) {
    if (!isAllowedSticker(sticker) || text || imagePath || file || gifUrl) {
      return jsonError("Invalid sticker", 400);
    }

    richFields = { content: sticker, sticker };
  } else if (gifUrl !== undefined && gifUrl !== null) {
    if (!isAllowedGifUrl(gifUrl) || text || imagePath || file) {
      return jsonError("Invalid GIF", 400);
    }

    richFields = { content: "GIF", gif_url: gifUrl };
  } else if (locationInput !== undefined && locationInput !== null) {
    const location = readLocation(locationInput);

    if (!location || text || imagePath || file) {
      return jsonError("Invalid location", 400);
    }

    richFields = { content: LOCATION_PREVIEW, location };
  }

  if (!text && !imagePath && !file && !richFields) {
    return jsonError("Message text or image is required", 400);
  }

  if (text.length > 4000) {
    return jsonError("Messages can be at most 4000 characters", 400);
  }

  /* ---------- uploads must be the sender's own ---------- */

  const ownPrefix = `${user.id}/${conversationId}/`;

  if (imagePath && (!imagePath.startsWith(ownPrefix) || imagePath.includes(".."))) {
    return jsonError("Invalid image path", 400);
  }

  let fileFields: {
    file_path: string;
    file_name: string;
    file_size: number;
    file_type: string;
  } | null = null;

  if (file) {
    const valid =
      typeof file.path === "string" &&
      file.path.startsWith(ownPrefix) &&
      !file.path.includes("..") &&
      typeof file.name === "string" &&
      file.name.trim().length > 0 &&
      file.name.length <= 200 &&
      typeof file.size === "number" &&
      file.size > 0 &&
      file.size <= MAX_FILE_SIZE_BYTES &&
      typeof file.type === "string" &&
      isAllowedFileType(file.type);

    if (!valid) {
      return jsonError("Invalid file", 400);
    }

    fileFields = {
      file_path: file.path as string,
      file_name: (file.name as string).trim(),
      file_size: file.size as number,
      file_type: file.type as string,
    };
  }

  /* ---------- voice message: an audio file + its length ---------- */

  let voiceField: { voice_duration_ms: number } | null = null;

  if (voiceDurationMs !== undefined && voiceDurationMs !== null) {
    const valid =
      fileFields !== null &&
      fileFields.file_type.startsWith("audio/") &&
      Number.isInteger(voiceDurationMs) &&
      voiceDurationMs > 0 &&
      voiceDurationMs <= MAX_VOICE_DURATION_MS;

    if (!valid) {
      return jsonError("Invalid voice message", 400);
    }

    voiceField = { voice_duration_ms: voiceDurationMs };
  }

  /* ---------- replies stay inside the conversation ---------- */

  if (replyToId !== undefined && replyToId !== null) {
    if (!isUuid(replyToId)) {
      return jsonError("Invalid reply", 400);
    }

    const { data: original, error: originalError } = await supabase
      .from("messages")
      .select("id")
      .eq("id", replyToId)
      .eq("conversation_id", conversationId)
      .maybeSingle();

    if (originalError) {
      console.error("Failed to load replied message:", originalError);
      return jsonError("Failed to save message", 500);
    }

    if (!original) {
      return jsonError("Invalid reply", 400);
    }
  }

  /* ---------- blocked users cannot message each other ---------- */

  const blocked = await checkBlockedInDirect(supabase, conversationId, user.id);

  if (blocked) {
    return jsonError(blocked, 403);
  }

  /* ---------- the uploads arrived, and are what they claim ---------- */

  const [storedImage, storedFile] = await Promise.all([
    imagePath ? checkStoredUpload(supabase, IMAGE_BUCKET, imagePath) : null,
    fileFields ? checkStoredUpload(supabase, FILE_BUCKET, fileFields.file_path) : null,
  ]);

  if (storedImage && !storedImage.ok) {
    return jsonError(storedImage.message, 400);
  }

  if (fileFields && storedFile) {
    if (!storedFile.ok) {
      return jsonError(storedFile.message, 400);
    }

    if (storedFile.type !== fileFields.file_type) {
      return jsonError("Invalid file", 400);
    }

    fileFields.file_size = storedFile.size;
  }

  const mentions = text
    ? await resolveMentions(supabase, conversationId, text, user.id)
    : [];

  const { data, error } = await supabase
    .from("messages")
    .insert({
      ...(id ? { id } : {}),
      conversation_id: conversationId,
      sender_id: user.id,
      content: text || null,
      image_url: imagePath || null,
      reply_to_id: isUuid(replyToId) ? replyToId : null,
      ...(fileFields ?? {}),
      ...(voiceField ?? {}),
      ...(mentions.length > 0 ? { mentions } : {}),
      ...(richFields ?? {}),
      status: "sent",
    })
    .select(MESSAGE_SELECT)
    .single();

  const other = await findIfTaken(supabase, id, error);

  if (other) {
    return answerAgain(supabase, other, conversationId, user.id);
  }

  if (error) {
    console.error("Failed to save message:", error);
    return jsonError("Failed to save message", 500);
  }

  if (toCompanion) {
    runAfterResponse("The AI's answer", () =>
      replyAsCompanion(supabase, {
        conversationId,
        userId: user.id,
        messageId: (data as MessageRow).id,
        helpOnly: toCompanion.helpOnly,
      }),
    );
  } else {
    schedulePush(() =>
      notifyNewMessage(supabase, {
        conversationId,
        senderId: user.id,
        preview: previewForPush(data as MessageRow),
        mentions,
      }),
    );
  }

  const [message] = await toApiMessages(supabase, [data as MessageRow], user.id);

  return NextResponse.json({ success: true, data: message }, { status: 201 });
}

/** Voice messages: at most 5 minutes. */
const MAX_VOICE_DURATION_MS = 5 * 60 * 1000;

/** POST with { forwardFromId }: copy a message into this conversation. */
async function createForwardedMessage(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  conversationId: string,
  userId: string,
  forwardFromId: string,
  id: string | undefined,
) {
  const blocked = await checkBlockedInDirect(supabase, conversationId, userId);

  if (blocked) {
    return jsonError(blocked, 403);
  }

  const prepared = await prepareForward(supabase, forwardFromId, userId, conversationId);

  if (!prepared.ok) {
    return jsonError(prepared.message, prepared.status);
  }

  const fields: ForwardFields = prepared.fields;

  const { data, error } = await supabase
    .from("messages")
    .insert({
      ...(id ? { id } : {}),
      conversation_id: conversationId,
      sender_id: userId,
      ...fields,
      status: "sent",
    })
    .select(MESSAGE_SELECT)
    .single();

  const other = await findIfTaken(supabase, id, error);

  if (other) {
    return answerAgain(supabase, other, conversationId, userId);
  }

  if (error) {
    console.error("Failed to save forwarded message:", error);
    return jsonError("Failed to forward message", 500);
  }

  schedulePush(() =>
    notifyNewMessage(supabase, {
      conversationId,
      senderId: userId,
      preview: `↪ ${previewForPush(data as MessageRow)}`,
    }),
  );

  const [message] = await toApiMessages(supabase, [data as MessageRow], userId);

  return NextResponse.json({ success: true, data: message }, { status: 201 });
}

/**
 * ============================================================
 * DELETE: delete my own message (for everyone)
 * ============================================================
 *
 * Body { messageId }
 *
 * The row stays (so replies and order keep working) but its
 * text, image and file are removed. Other members see the
 * change through the realtime UPDATE event.
 */
export async function DELETE(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { conversationId } = await params;
  const body = await request.json().catch(() => null);
  const messageId = body?.messageId;

  if (!isUuid(messageId)) {
    return jsonError("A valid messageId is required", 400);
  }

  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(
    supabase,
    conversationId,
    user.id,
  );

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { data: existing, error: existingError } = await supabase
    .from("messages")
    .select(MESSAGE_SELECT)
    .eq("id", messageId)
    .eq("conversation_id", conversationId)
    .maybeSingle();

  if (existingError) {
    console.error("Failed to load message:", existingError);
    return jsonError("Failed to delete message", 500);
  }

  if (!existing) {
    return jsonError("Message not found", 404);
  }

  const row = existing as MessageRow;

  if (row.sender_id !== user.id) {
    return jsonError("You can only delete your own messages", 403);
  }

  const now = new Date().toISOString();

  const { data, error } = await supabase
    .from("messages")
    .update({
      deleted_at: now,
      content: null,
      image_url: null,
      file_path: null,
      file_name: null,
      file_size: null,
      file_type: null,
      updated_at: now,
    })
    .eq("id", messageId)
    .eq("sender_id", user.id)
    .select(MESSAGE_SELECT)
    .single();

  if (error) {
    console.error("Failed to delete message:", error);
    return jsonError("Failed to delete message", 500);
  }

  /* ---------- remove stored files (best effort) ---------- */

  if (row.image_url) {
    const { error: removeError } = await supabase.storage
      .from(IMAGE_BUCKET)
      .remove([row.image_url]);

    if (removeError) {
      console.error("Failed to remove message image:", removeError);
    }
  }

  if (row.file_path) {
    const { error: removeError } = await supabase.storage
      .from(FILE_BUCKET)
      .remove([row.file_path]);

    if (removeError) {
      console.error("Failed to remove message file:", removeError);
    }
  }

  const [message] = await toApiMessages(supabase, [data as MessageRow], user.id);

  return NextResponse.json({ success: true, data: message });
}
