import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  AVATAR_BUCKET,
  getAvatarExtension,
  getAvatarPathFromUrl,
  matchesImageSignature,
} from "@/lib/profiles/avatar";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/** Cover photos live next to avatars (public bucket), ≤ 5 MB. */
const MAX_COVER_BYTES = 5 * 1024 * 1024;

type AdminClient = ReturnType<typeof createSupabaseAdminClient>;

/** Save cover_url and delete the previous file (my folder only). */
async function replaceCover(supabase: AdminClient, userId: string, coverUrl: string | null) {
  const { data: current } = await supabase.from("profiles").select("cover_url").eq("id", userId).maybeSingle();

  const { error } = await supabase
    .from("profiles")
    .update({ cover_url: coverUrl, updated_at: new Date().toISOString() })
    .eq("id", userId);

  if (error) {
    return error;
  }

  const oldPath = getAvatarPathFromUrl((current as { cover_url?: string | null } | null)?.cover_url ?? null);

  if (oldPath && oldPath.startsWith(`${userId}/`)) {
    await supabase.storage.from(AVATAR_BUCKET).remove([oldPath]);
  }

  return null;
}

/**
 * POST /api/profile/cover   (multipart: file)
 * data: { coverUrl }
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");

  if (!file || typeof file === "string") {
    return jsonError("Image file is required", 400);
  }

  const extension = getAvatarExtension(file.type);

  if (!extension) {
    return jsonError("Use a PNG, JPEG, WebP or GIF image", 400);
  }

  if (file.size > MAX_COVER_BYTES) {
    return jsonError("Cover photos can be at most 5 MB", 400);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());

  if (!matchesImageSignature(bytes, file.type)) {
    return jsonError("The file is not a valid image", 400);
  }

  const supabase = createSupabaseAdminClient();
  const path = `${user.id}/cover-${crypto.randomUUID()}.${extension}`;

  const { error: uploadError } = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(path, bytes, { contentType: file.type, upsert: false });

  if (uploadError) {
    console.error("Failed to upload cover:", uploadError);
    return jsonError("Failed to upload image", 500);
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path);

  const error = await replaceCover(supabase, user.id, publicUrl);

  if (error) {
    console.error("Failed to save cover:", error);
    await supabase.storage.from(AVATAR_BUCKET).remove([path]);
    return jsonError("Failed to save image", 500);
  }

  return NextResponse.json({ success: true, data: { coverUrl: publicUrl } });
}

/** DELETE /api/profile/cover — remove the cover photo. */
export async function DELETE() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const error = await replaceCover(createSupabaseAdminClient(), user.id, null);

  if (error) {
    console.error("Failed to remove cover:", error);
    return jsonError("Failed to save image", 500);
  }

  return NextResponse.json({ success: true, data: { coverUrl: null } });
}
