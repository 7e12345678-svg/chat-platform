import { NextResponse } from "next/server";
import { rateLimitResponse } from "@/lib/rate-limit";

import { requireUser } from "@/lib/auth/requireUser";
import {
  isAllowedFileType,
  MAX_FILE_SIZE_BYTES,
  toSafeFileName,
} from "@/lib/chat/attachments";
import { FILE_BUCKET } from "@/lib/chat/message-api";
import {
  checkConversationMembership,
  membershipErrorResponse,
} from "@/lib/chat/membership";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/conversations/[conversationId]/files  (multipart)
 * ============================================================
 *
 * Upload a document/audio/video attachment (10 MB max) to the
 * private message-files bucket. Returns
 * { path, name, size, type } to send with POST .../messages.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("upload", user.id);

  if (limited) {
    return limited;
  }

  const { conversationId } = await params;

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");

  if (!file || typeof file === "string") {
    return jsonError("File is required", 400);
  }

  if (!isAllowedFileType(file.type)) {
    return jsonError("This file type is not supported", 400);
  }

  if (file.size === 0 || file.size > MAX_FILE_SIZE_BYTES) {
    return jsonError("Files must be 10 MB or smaller", 400);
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

  const path = [
    user.id,
    conversationId,
    `${crypto.randomUUID()}-${toSafeFileName(file.name)}`,
  ].join("/");

  const { error } = await supabase.storage
    .from(FILE_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });

  if (error) {
    console.error("Failed to upload file:", error);
    return jsonError("Failed to upload file", 500);
  }

  return NextResponse.json(
    {
      success: true,
      data: {
        path,
        name: file.name.slice(0, 200),
        size: file.size,
        type: file.type,
      },
    },
    { status: 201 },
  );
}
