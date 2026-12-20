import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  checkConversationMembership,
  membershipErrorResponse,
} from "@/lib/chat/membership";
import {
  EMPTY_SETTINGS,
  MAX_PINNED_CHATS,
  mapSettingsRow,
  muteUntil,
  SettingsPatchSchema,
} from "@/lib/chat/organize";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

const SETTINGS_COLUMNS = "conversation_id, muted_until, archived_at, pinned_at, folder_id";

/**
 * ============================================================
 * PATCH /api/conversations/[conversationId]/settings
 * ============================================================
 *
 * Body (any of): { muteMinutes: number | -1 | null,
 *   archived: boolean, pinned: boolean, folderId: uuid | null }
 *
 * My private settings for one chat. Nobody else sees them.
 * data: ChatSettings
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { conversationId } = await params;
  const parsed = SettingsPatchSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid settings", 400);
  }

  const patch = parsed.data;
  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { data: current, error: currentError } = await supabase
    .from("conversation_settings")
    .select(SETTINGS_COLUMNS)
    .eq("user_id", user.id)
    .eq("conversation_id", conversationId)
    .maybeSingle();

  if (currentError) {
    console.error("Failed to load chat settings:", currentError);
    return jsonError("Failed to update chat", 500);
  }

  const now = new Date().toISOString();
  const row: Record<string, unknown> = {
    user_id: user.id,
    conversation_id: conversationId,
    muted_until: current?.muted_until ?? null,
    archived_at: current?.archived_at ?? null,
    pinned_at: current?.pinned_at ?? null,
    folder_id: current?.folder_id ?? null,
    updated_at: now,
  };

  if (patch.muteMinutes !== undefined) {
    row.muted_until = muteUntil(patch.muteMinutes);
  }

  if (patch.archived !== undefined) {
    row.archived_at = patch.archived ? (current?.archived_at ?? now) : null;
  }

  if (patch.pinned !== undefined) {
    if (patch.pinned && !current?.pinned_at) {
      const { count, error: countError } = await supabase
        .from("conversation_settings")
        .select("conversation_id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .not("pinned_at", "is", null);

      if (countError) {
        console.error("Failed to count pinned chats:", countError);
        return jsonError("Failed to update chat", 500);
      }

      if ((count ?? 0) >= MAX_PINNED_CHATS) {
        return jsonError(`You can pin up to ${MAX_PINNED_CHATS} chats`, 409);
      }
    }

    row.pinned_at = patch.pinned ? (current?.pinned_at ?? now) : null;
  }

  if (patch.folderId !== undefined) {
    if (patch.folderId) {
      const { data: folder, error: folderError } = await supabase
        .from("chat_folders")
        .select("id")
        .eq("id", patch.folderId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (folderError) {
        console.error("Failed to load folder:", folderError);
        return jsonError("Failed to update chat", 500);
      }

      if (!folder) {
        return jsonError("Folder not found", 404);
      }
    }

    row.folder_id = patch.folderId;
  }

  const { data: saved, error: saveError } = await supabase
    .from("conversation_settings")
    .upsert(row, { onConflict: "user_id,conversation_id" })
    .select(SETTINGS_COLUMNS)
    .single();

  if (saveError) {
    console.error("Failed to save chat settings:", saveError);
    return jsonError("Failed to update chat", 500);
  }

  return NextResponse.json({
    success: true,
    data: saved ? mapSettingsRow(saved) : EMPTY_SETTINGS,
  });
}
