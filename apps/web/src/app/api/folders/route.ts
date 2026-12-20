import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { FolderNameSchema, MAX_FOLDERS, type ChatFolder } from "@/lib/chat/organize";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * GET /api/folders
 * ============================================================
 *
 * My chat folders, in order. data: ChatFolder[]
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const supabase = createSupabaseAdminClient();

  const { data, error } = await supabase
    .from("chat_folders")
    .select("id, name, position")
    .eq("user_id", user.id)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Failed to load folders:", error);
    return jsonError("Failed to load folders", 500);
  }

  return NextResponse.json({ success: true, data: (data ?? []) as ChatFolder[] });
}

/**
 * ============================================================
 * POST /api/folders
 * ============================================================
 *
 * Body { name }. 201, data: ChatFolder
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const body = await request.json().catch(() => null);
  const parsed = FolderNameSchema.safeParse(body?.name);

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid folder name", 400);
  }

  const supabase = createSupabaseAdminClient();

  const { count, error: countError } = await supabase
    .from("chat_folders")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);

  if (countError) {
    console.error("Failed to count folders:", countError);
    return jsonError("Failed to create folder", 500);
  }

  if ((count ?? 0) >= MAX_FOLDERS) {
    return jsonError(`You can have up to ${MAX_FOLDERS} folders`, 409);
  }

  const { data, error } = await supabase
    .from("chat_folders")
    .insert({ user_id: user.id, name: parsed.data, position: count ?? 0 })
    .select("id, name, position")
    .single();

  if (error || !data) {
    console.error("Failed to create folder:", error);
    return jsonError("Failed to create folder", 500);
  }

  return NextResponse.json({ success: true, data: data as ChatFolder }, { status: 201 });
}
