import { t, tn } from "@/lib/i18n";

/* ============================================================
 * POSTS: BROWSER HELPERS
 * ============================================================ */

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

/** JSON request to our API with the { success, data, message } envelope. */
export async function apiRequest<T>(url: string, init: RequestInit = {}, fallback = "Something went wrong"): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, {
      ...init,
      headers: init.body ? { "Content-Type": "application/json" } : undefined,
    });
    const result = await response.json().catch(() => null);

    if (!response.ok || !result?.success) {
      return { ok: false, status: response.status, message: t(result?.message || fallback) };
    }

    return { ok: true, data: result.data as T };
  } catch (error) {
    console.error(fallback, error);
    return { ok: false, status: 0, message: t(fallback) };
  }
}

/**
 * Upload a file to a Supabase signed upload URL, reporting
 * progress (0–1). Same request as storage-js uploadToSignedUrl.
 */
export function uploadToSignedUrl(
  signedUrl: string,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const body = new FormData();

    body.append("cacheControl", "3600");
    body.append("", file);

    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress?.(event.loaded / event.total);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(1);
        resolve();
      } else {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("Upload failed"));
    xhr.send(body);
  });
}

/** Natural size of a photo or video, or null if it can't be read. */
export function readMediaSize(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const done = (size: { width: number; height: number } | null) => {
      URL.revokeObjectURL(url);
      resolve(size && size.width > 0 && size.height > 0 ? size : null);
    };

    if (file.type.startsWith("video/")) {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.onloadedmetadata = () => done({ width: video.videoWidth, height: video.videoHeight });
      video.onerror = () => done(null);
      video.src = url;
    } else {
      const image = new Image();
      image.onload = () => done({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => done(null);
      image.src = url;
    }

    // Never wait forever (some formats don't report a size).
    setTimeout(() => done(null), 5000);
  });
}

/** "Just now", "5m", "3h", "2d", then a date. */
export function formatPostTime(iso: string, now = Date.now()): string {
  const time = Date.parse(iso);
  const seconds = Math.max(0, Math.round((now - time) / 1000));

  if (seconds < 60) return t("Just now");

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t("{n}m", { n: minutes });

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("{n}h", { n: hours });

  const days = Math.floor(hours / 24);
  if (days < 7) return t("{n}d", { n: days });

  return new Date(time).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(new Date(time).getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}),
  });
}

export function formatLikes(count: number): string {
  return tn(count, "{n} like", "{n} likes");
}

export function formatComments(count: number): string {
  return tn(count, "{n} comment", "{n} comments");
}

/** Display aspect ratio for media, kept between 4:5 and 1.91:1. */
export function mediaAspect(width: number | null, height: number | null): number {
  if (!width || !height) return 1;
  return Math.min(1.91, Math.max(0.8, width / height));
}
