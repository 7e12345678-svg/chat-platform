import { t, tn } from "@/lib/i18n";

/* ============================================================
 * POSTS: BROWSER HELPERS
 * ============================================================ */

export type ApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      status: number;
      message: string;
      /** Seconds to wait after too many requests (429), when the server says. */
      retryAfter?: number;
    };

/** JSON request to our API with the { success, data, message } envelope. */
export async function apiRequest<T>(url: string, init: RequestInit = {}, fallback = "Something went wrong"): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, {
      ...init,
      headers: init.body ? { "Content-Type": "application/json" } : undefined,
    });
    const result = await response.json().catch(() => null);

    if (!response.ok || !result?.success) {
      return {
        ok: false,
        status: response.status,
        message: t(result?.message || fallback),
        retryAfter: response.status === 429 ? Number(response.headers.get("Retry-After")) || undefined : undefined,
      };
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
 * Rejects with a TypeError when there's no connection, like fetch.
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
    xhr.onerror = () => reject(new TypeError("Upload failed"));
    xhr.send(body);
  });
}

export interface MediaInfo {
  width: number;
  height: number;
  /** Videos: seconds. */
  duration?: number;
}

/** Natural size (and video length) of a file, or null if unreadable. */
export function readMediaSize(file: File): Promise<MediaInfo | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    let finished = false;
    const done = (size: MediaInfo | null) => {
      if (finished) return;
      finished = true;
      URL.revokeObjectURL(url);
      resolve(size && size.width > 0 && size.height > 0 ? size : null);
    };

    if (file.type.startsWith("video/")) {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.onloadedmetadata = () =>
        done({
          width: video.videoWidth,
          height: video.videoHeight,
          ...(Number.isFinite(video.duration) ? { duration: Math.round(video.duration * 10) / 10 } : {}),
        });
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

/**
 * A still JPEG from early in a video (shown before it plays and
 * in grids), or null when the browser can't draw it.
 */
export function capturePoster(file: File, maxSide = 720): Promise<Blob | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let finished = false;
    const done = (blob: Blob | null) => {
      if (finished) return;
      finished = true;
      URL.revokeObjectURL(url);
      resolve(blob);
    };

    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onloadeddata = () => {
      video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
    };
    video.onseeked = () => {
      const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const context = canvas.getContext("2d");

      if (!context) return done(null);

      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => done(blob), "image/jpeg", 0.8);
      } catch {
        done(null);
      }
    };
    video.onerror = () => done(null);
    video.src = url;

    setTimeout(() => done(null), 8000);
  });
}

/** 999, 1.2K, 3.4M */
export function formatCount(value: number): string {
  if (value < 1000) return String(value);
  if (value < 1_000_000) return `${Math.round(value / 100) / 10}K`.replace(".0K", "K");
  return `${Math.round(value / 100_000) / 10}M`.replace(".0M", "M");
}

export function formatViews(count: number): string {
  return count === 1 ? t("1 view") : t("{n} views", { n: formatCount(count) });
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

/** When a scheduled post goes out: "Dec 21, 9:00 AM". */
export function formatScheduled(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "YYYY-MM-DDTHH:mm" in local time, for <input type="datetime-local">. */
export function toLocalInputValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
