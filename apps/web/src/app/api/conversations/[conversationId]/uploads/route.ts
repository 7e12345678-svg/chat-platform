import { NextResponse } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/auth/requireUser";
import { validateAttachment } from "@/lib/chat/attachments";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { newUploadPlace } from "@/lib/chat/uploads";
import { rateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

const UploadSchema = z.object({
  name: z.string().min(1).max(1000),
  type: z.string().max(200),
  size: z.number().int().positive(),
});

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/conversations/[conversationId]/uploads
 * ============================================================
 *
 * Body { name, type, size }  (a photo up to 5 MB, a file up to 10 MB)
 * data: { path, signedUrl }
 *
 * The browser PUTs the file to this signed URL, then sends the
 * path with POST .../messages, which checks what was uploaded.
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

  const parsed = UploadSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError("Invalid upload", 400);
  }

  const problem = validateAttachment(parsed.data);

  if (problem) {
    return jsonError(problem, 400);
  }

  const { conversationId } = await params;
  const supabase = createSupabaseAdminClient();
  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { bucket, path } = newUploadPlace(user.id, conversationId, parsed.data);
  const { data, error } = await supabase.storage.from(bucket).createSignedUploadUrl(path);

  if (error || !data) {
    console.error("Failed to create upload URL:", error);
    return jsonError("Could not start the upload", 500);
  }

  return NextResponse.json({ success: true, data: { path, signedUrl: data.signedUrl } });
}
