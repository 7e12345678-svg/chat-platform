import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { FolderNameSchema, type ChatFolder } from "@/lib/chat/organize";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ folderId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * PATCH /api/folders/[folderId]   Body { name }  → rename
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { folderId } = await params;

  if (!isUuid(folderId)) {
    return jsonError("Folder not found", 404);
  }

  const body = await request.json().catch(() => null);
  const parsed = FolderNameSchema.safeParse(body?.name);

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid folder name", 400);
  }

  const supabase = createSupabaseAdminClient();

  const { data, error } = await supabase
    .from("chat_folders")
    .update({ name: parsed.data })
    .eq("id", folderId)
    .eq("user_id", user.id)
    .select("id, name, position")
    .maybeSingle();

  if (error) {
    console.error("Failed to rename folder:", error);
    return jsonError("Failed to rename folder", 500);
  }

  if (!data) {
    return jsonError("Folder not found", 404);
  }

  return NextResponse.json({ success: true, data: data as ChatFolder });
}

/**
 * DELETE /api/folders/[folderId]
 *
 * Chats in the folder stay; they just leave it (folder_id is
 * set to null by the foreign key).
 */
export async function DELETE(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { folderId } = await params;

  if (!isUuid(folderId)) {
    return jsonError("Folder not found", 404);
  }

  const supabase = createSupabaseAdminClient();

  const { data, error } = await supabase
    .from("chat_folders")
    .delete()
    .eq("id", folderId)
    .eq("user_id", user.id)
    .select("id");

  if (error) {
    console.error("Failed to delete folder:", error);
    return jsonError("Failed to delete folder", 500);
  }

  if (!data || (data as unknown[]).length === 0) {
    return jsonError("Folder not found", 404);
  }

  return NextResponse.json({ success: true, data: { id: folderId } });
}
