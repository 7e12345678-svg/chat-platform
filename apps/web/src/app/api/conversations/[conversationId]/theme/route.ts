import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { MAX_IMAGE_SIZE_BYTES } from "@/lib/chat/attachments";
import {
  isChatThemeId,
  isPhotoAccent,
  THEME_EVENT_PREVIEW,
  THEME_RESET_PREVIEW,
  themeEventInfo,
  type ChatThemeId,
} from "@/lib/chat/chat-themes";
import {
  isMissingThemeColumn,
  loadConversationTheme,
  loadThemeRow,
  themeFromRow,
  type ThemeRow,
} from "@/lib/chat/conversation-theme";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { IMAGE_BUCKET, MESSAGE_SELECT, toApiMessages, type MessageRow } from "@/lib/chat/message-api";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

const NEEDS_MIGRATION = "Themes need a database update. Please try again later.";

const PHOTO_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

type ThemeChoice =
  | { kind: "preset"; theme: ChatThemeId | null }
  | { kind: "photo"; file: File; accent: string };

/** The request body as a choice, or an error message. */
async function readChoice(request: Request): Promise<ThemeChoice | string> {
  if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    const accent = form?.get("accent");

    if (!(file instanceof File) || !PHOTO_EXTENSIONS[file.type]) {
      return "Choose a JPG, PNG or WebP photo";
    }

    if (file.size === 0 || file.size > MAX_IMAGE_SIZE_BYTES) {
      return "Images must be 5 MB or smaller";
    }

    if (!isPhotoAccent(accent)) {
      return "Unknown theme";
    }

    return { kind: "photo", file, accent };
  }

  const body = (await request.json().catch(() => null)) as { theme?: unknown } | null;

  if (!body || !("theme" in body) || (body.theme !== null && !isChatThemeId(body.theme))) {
    return "Unknown theme";
  }

  return { kind: "preset", theme: body.theme as ChatThemeId | null };
}

/**
 * ============================================================
 * GET /api/conversations/[conversationId]/theme
 * ============================================================
 *
 * The chat's theme for a member: { theme } (null = normal look).
 * Clients ask after a "changed the theme" line arrives.
 */
export async function GET(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { conversationId } = await params;
  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  return NextResponse.json({
    success: true,
    data: { theme: await loadConversationTheme(supabase, conversationId) },
  });
}

/**
 * ============================================================
 * PUT /api/conversations/[conversationId]/theme
 * ============================================================
 *
 * Any member sets the look everyone in the chat sees:
 * - JSON { theme: "ocean" | … | null }  (null = normal look)
 * - multipart { file, accent }           (a photo background)
 *
 * Writes one quiet line into the chat ({ event: "theme" } in
 * call_info, status "read": never unread, no push). Returns
 * { theme, message }.
 */
export async function PUT(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("chatTheme", user.id);

  if (limited) {
    return limited;
  }

  const { conversationId } = await params;
  const choice = await readChoice(request);

  if (typeof choice === "string") {
    return jsonError(choice, 400);
  }

  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const current = await loadThemeRow(supabase, conversationId);

  if (current.error) {
    if (isMissingThemeColumn(current.error)) {
      return jsonError(NEEDS_MIGRATION, 503);
    }

    console.error("Failed to load the chat theme:", current.error);
    return jsonError("Could not change the theme", 500);
  }

  if (!current.data) {
    return jsonError("Conversation not found", 404);
  }

  /* ---------- 1. the photo, in the chat's private folder ---------- */

  let backgroundPath: string | null = null;

  if (choice.kind === "photo") {
    backgroundPath = `${conversationId}/theme/${crypto.randomUUID()}.${PHOTO_EXTENSIONS[choice.file.type]}`;

    const { error } = await supabase.storage
      .from(IMAGE_BUCKET)
      .upload(backgroundPath, choice.file, { contentType: choice.file.type, upsert: false });

    if (error) {
      console.error("Failed to upload the theme photo:", error);
      return jsonError("Could not change the theme", 500);
    }
  }

  /* ---------- 2. the chat's theme ---------- */

  const next: Omit<ThemeRow, "id"> =
    choice.kind === "photo"
      ? { theme: "photo", theme_accent: choice.accent, theme_background_path: backgroundPath }
      : { theme: choice.theme, theme_accent: null, theme_background_path: null };

  const { error: updateError } = await supabase.from("conversations").update(next).eq("id", conversationId);

  if (updateError) {
    if (backgroundPath) {
      await supabase.storage.from(IMAGE_BUCKET).remove([backgroundPath]);
    }

    if (isMissingThemeColumn(updateError)) {
      return jsonError(NEEDS_MIGRATION, 503);
    }

    console.error("Failed to save the chat theme:", updateError);
    return jsonError("Could not change the theme", 500);
  }

  // The old photo isn't needed by anyone any more.
  const oldPath = current.data.theme_background_path;

  if (oldPath && oldPath !== backgroundPath) {
    const { error } = await supabase.storage.from(IMAGE_BUCKET).remove([oldPath]);

    if (error) {
      console.error("Failed to delete the old theme photo:", error);
    }
  }

  /* ---------- 3. the quiet line in the chat ---------- */

  const { data: row, error: insertError } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      sender_id: user.id,
      content: next.theme ? THEME_EVENT_PREVIEW : THEME_RESET_PREVIEW,
      call_info: themeEventInfo(next.theme as ChatThemeId | "photo" | null),
      status: "read",
    })
    .select(MESSAGE_SELECT)
    .single();

  if (insertError) {
    // The theme is saved; others see it the next time they open the chat.
    console.error("Failed to announce the theme change:", insertError);
  }

  const [theme, messages] = await Promise.all([
    themeFromRow(supabase, { id: conversationId, ...next }),
    row ? toApiMessages(supabase, [row as MessageRow], user.id) : Promise.resolve([]),
  ]);

  return NextResponse.json({ success: true, data: { theme, message: messages[0] ?? null } });
}
