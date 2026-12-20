/* ============================================================
 * MESSAGE ATTACHMENTS
 *
 * Keep in sync with the "message-files" bucket in
 * supabase/migrations/20261221000000_messages_unread_friends_calls.sql
 * ============================================================ */

export const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
];

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;

export const ALLOWED_FILE_TYPES = [
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/zip",
  "application/x-zip-compressed",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/webm",
  "audio/ogg",
  "video/mp4",
  "video/webm",
];

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;

/** `accept` attribute for the composer's file picker. */
export const ATTACHMENT_ACCEPT = [
  ...ALLOWED_IMAGE_TYPES,
  ...ALLOWED_FILE_TYPES,
].join(",");

export function isImageType(type: string): boolean {
  return ALLOWED_IMAGE_TYPES.includes(type);
}

export function isAllowedFileType(type: string): boolean {
  return ALLOWED_FILE_TYPES.includes(type);
}

/** Validation message for an attachment, or null when valid. */
export function validateAttachment(file: {
  type: string;
  size: number;
}): string | null {
  if (isImageType(file.type)) {
    return file.size > MAX_IMAGE_SIZE_BYTES
      ? "Images must be 5 MB or smaller"
      : null;
  }

  if (isAllowedFileType(file.type)) {
    return file.size > MAX_FILE_SIZE_BYTES
      ? "Files must be 10 MB or smaller"
      : null;
  }

  return "This file type is not supported";
}

/** Storage-safe version of a file name (keeps the extension). */
export function toSafeFileName(name: string): string {
  const safe = name
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .slice(-100);

  return safe && safe !== "." && safe !== ".." ? safe : "file";
}

/** "1.2 MB", "820 KB" */
export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
