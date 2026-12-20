import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  AVATAR_BUCKET,
  getAvatarExtension,
  getAvatarPathFromUrl,
  MAX_AVATAR_SIZE_BYTES,
  matchesImageSignature,
} from "@/lib/profiles/avatar";
import {
  mapProfileRow,
  PROFILE_SELECT,
  type ProfileRow,
} from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

type AdminClient = ReturnType<typeof createSupabaseAdminClient>;

/** Set avatar_url, delete the previous file, return the profile. */
async function replaceAvatar(
  supabase: AdminClient,
  userId: string,
  avatarUrl: string | null,
) {
  const { data: current } = await supabase
    .from("profiles")
    .select("avatar_url")
    .eq("id", userId)
    .maybeSingle();

  const { data, error } = await supabase
    .from("profiles")
    .update({ avatar_url: avatarUrl, updated_at: new Date().toISOString() })
    .eq("id", userId)
    .select(PROFILE_SELECT)
    .single();

  if (error) {
    return { ok: false as const, error };
  }

  const oldPath = getAvatarPathFromUrl(current?.avatar_url ?? null);

  // Only delete files inside this user's own folder.
  if (oldPath && oldPath.startsWith(`${userId}/`)) {
    const { error: removeError } = await supabase.storage
      .from(AVATAR_BUCKET)
      .remove([oldPath]);

    if (removeError) {
      console.error("Failed to delete old avatar:", removeError);
    }
  }

  return { ok: true as const, profile: mapProfileRow(data as ProfileRow) };
}

/**
 * ============================================================
 * POST /api/profile/avatar   (multipart: file)
 * ============================================================
 *
 * Upload a new profile picture (PNG, JPEG, WebP or GIF, 2 MB).
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");

  // Not `instanceof File`: the File class can differ between
  // runtimes (e.g. tests), while FormData entries are File | string.
  if (!file || typeof file === "string") {
    return jsonError("Image file is required", 400);
  }

  const extension = getAvatarExtension(file.type);

  if (!extension) {
    return jsonError("Use a PNG, JPEG, WebP or GIF image", 400);
  }

  if (file.size > MAX_AVATAR_SIZE_BYTES) {
    return jsonError("Image must be 2 MB or smaller", 400);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());

  if (!matchesImageSignature(bytes, file.type)) {
    return jsonError("The file is not a valid image", 400);
  }

  const supabase = createSupabaseAdminClient();
  const path = `${user.id}/${crypto.randomUUID()}.${extension}`;

  const { error: uploadError } = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(path, bytes, { contentType: file.type, upsert: false });

  if (uploadError) {
    console.error("Failed to upload avatar:", uploadError);
    return jsonError("Failed to upload image", 500);
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path);

  const result = await replaceAvatar(supabase, user.id, publicUrl);

  if (!result.ok) {
    console.error("Failed to save avatar:", result.error);
    await supabase.storage.from(AVATAR_BUCKET).remove([path]);
    return jsonError("Failed to save image", 500);
  }

  return NextResponse.json({ success: true, data: result.profile });
}

/**
 * ============================================================
 * DELETE /api/profile/avatar
 * ============================================================
 *
 * Remove the profile picture (back to the initial letter).
 */
export async function DELETE() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const supabase = createSupabaseAdminClient();
  const result = await replaceAvatar(supabase, user.id, null);

  if (!result.ok) {
    console.error("Failed to remove avatar:", result.error);
    return jsonError("Failed to remove image", 500);
  }

  return NextResponse.json({ success: true, data: result.profile });
}
