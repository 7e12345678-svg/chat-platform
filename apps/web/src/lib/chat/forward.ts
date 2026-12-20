import type { SupabaseClient } from "@supabase/supabase-js";
import { readLocation, type MessageLocation } from "@/lib/chat/location";

import { checkConversationMembership } from "./membership";
import {
  FILE_BUCKET,
  IMAGE_BUCKET,
  MESSAGE_SELECT,
  type MessageRow,
} from "./message-api";

/* ============================================================
 * FORWARD A MESSAGE
 *
 * The forwarded copy gets its own storage objects (under the
 * forwarder's folder for the target conversation), so deleting
 * either message never breaks the other.
 * ============================================================ */

export interface ForwardFields {
  content: string | null;
  image_url: string | null;
  file_path: string | null;
  file_name: string | null;
  file_size: number | null;
  file_type: string | null;
  voice_duration_ms: number | null;
  sticker: string | null;
  gif_url: string | null;
  location: MessageLocation | null;
  forwarded: true;
}

export type ForwardResult =
  | { ok: true; fields: ForwardFields }
  | { ok: false; status: 403 | 404 | 500; message: string };

/** "uuid-report.pdf" → "report.pdf" */
function originalName(path: string): string {
  const base = path.split("/").pop() ?? "file";
  return base.replace(/^[0-9a-f-]{36}-/i, "") || "file";
}

async function copyObject(
  supabase: SupabaseClient,
  bucket: string,
  fromPath: string,
  userId: string,
  targetConversationId: string,
): Promise<string | null> {
  const toPath = [
    userId,
    targetConversationId,
    `${crypto.randomUUID()}-${originalName(fromPath)}`,
  ].join("/");

  const { error } = await supabase.storage.from(bucket).copy(fromPath, toPath);

  if (error) {
    console.error(`Failed to copy ${bucket} object for forward:`, error);
    return null;
  }

  return toPath;
}

export async function prepareForward(
  supabase: SupabaseClient,
  messageId: string,
  userId: string,
  targetConversationId: string,
): Promise<ForwardResult> {
  const { data, error } = await supabase
    .from("messages")
    .select(MESSAGE_SELECT)
    .eq("id", messageId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load message to forward:", error);
    return { ok: false, status: 500, message: "Failed to forward message" };
  }

  const original = data as MessageRow | null;

  if (!original || original.deleted_at) {
    return { ok: false, status: 404, message: "Message not found" };
  }

  if (original.has_poll) {
    return { ok: false, status: 403, message: "Polls can't be forwarded" };
  }

  if (original.call_info) {
    return { ok: false, status: 403, message: "Calls can't be forwarded" };
  }

  // Only messages I can see may be forwarded.
  const membership = await checkConversationMembership(
    supabase,
    original.conversation_id,
    userId,
  );

  if (!membership.ok) {
    return membership.status === 500
      ? { ok: false, status: 500, message: "Failed to forward message" }
      : { ok: false, status: 404, message: "Message not found" };
  }

  let imagePath: string | null = null;
  let filePath: string | null = null;

  if (original.image_url) {
    imagePath = await copyObject(
      supabase,
      IMAGE_BUCKET,
      original.image_url,
      userId,
      targetConversationId,
    );

    if (!imagePath) {
      return { ok: false, status: 500, message: "Failed to forward message" };
    }
  }

  if (original.file_path) {
    filePath = await copyObject(
      supabase,
      FILE_BUCKET,
      original.file_path,
      userId,
      targetConversationId,
    );

    if (!filePath) {
      return { ok: false, status: 500, message: "Failed to forward message" };
    }
  }

  if (!original.content && !imagePath && !filePath) {
    return { ok: false, status: 404, message: "Message not found" };
  }

  return {
    ok: true,
    fields: {
      content: original.content,
      image_url: imagePath,
      file_path: filePath,
      file_name: filePath ? original.file_name ?? originalName(filePath) : null,
      file_size: filePath ? original.file_size ?? null : null,
      file_type: filePath ? original.file_type ?? null : null,
      voice_duration_ms: filePath ? original.voice_duration_ms ?? null : null,
      sticker: original.sticker ?? null,
      gif_url: original.gif_url ?? null,
      location: readLocation(original.location),
      forwarded: true,
    },
  };
}
