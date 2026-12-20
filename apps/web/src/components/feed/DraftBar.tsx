"use client";

import { useState } from "react";
import { CalendarClock, Clock, FileText, Send } from "lucide-react";

import { t } from "@/lib/i18n";
import type { ApiPost } from "@/lib/posts-shared";
import { apiRequest, formatScheduled, toLocalInputValue } from "@/lib/posts-client";

/**
 * On my drafts and scheduled posts: what they are, and buttons to
 * share now, pick (or change) a time, or move back to drafts.
 */
export function DraftBar({
  post,
  onChange,
  onError,
  onToast,
}: {
  post: ApiPost;
  onChange: (post: ApiPost) => void;
  onError: (message: string) => void;
  onToast?: (message: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [when, setWhen] = useState(() =>
    toLocalInputValue(post.scheduledFor ? new Date(post.scheduledFor) : new Date(Date.now() + 60 * 60 * 1000)),
  );
  const [busy, setBusy] = useState(false);
  const [earliest] = useState(() => toLocalInputValue(new Date(Date.now() + 5 * 60 * 1000)));

  const update = async (body: Record<string, unknown>, done: (updated: ApiPost) => string) => {
    setBusy(true);
    const result = await apiRequest<ApiPost>(
      `/api/posts/${post.id}`,
      { method: "PATCH", body: JSON.stringify(body) },
      "Failed to save the post",
    );
    setBusy(false);

    if (!result.ok) {
      onError(result.message);
      return;
    }

    setPicking(false);
    onChange(result.data);
    onToast?.(done(result.data));
  };

  const schedule = () => {
    const time = new Date(when);

    if (Number.isNaN(time.getTime()) || time.getTime() < Date.now() + 5 * 60 * 1000) {
      onError(t("Pick a time at least 5 minutes from now"));
      return;
    }

    void update({ publish: "schedule", scheduledAt: time.toISOString() }, (updated) =>
      t("Scheduled for {time}", { time: formatScheduled(updated.scheduledFor ?? time.toISOString()) }),
    );
  };

  const button =
    "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium disabled:opacity-50 bg-(--surface-hover) text-(--text-primary) hover:brightness-110";

  return (
    <div role="status" className="space-y-2 border-b border-(--border) bg-(--primary)/10 px-4 py-2.5">
      <p className="flex items-center gap-1.5 text-xs font-medium text-(--text-primary)">
        {post.isDraft ? <FileText aria-hidden="true" size={14} /> : <Clock aria-hidden="true" size={14} />}
        {post.isDraft
          ? t("Draft · only you can see it")
          : t("Scheduled for {time}", { time: formatScheduled(post.scheduledFor!) })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void update({ publish: "now" }, () => t("Post shared"))}
          className="inline-flex items-center gap-1.5 rounded-lg bg-(--primary) px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50"
        >
          <Send aria-hidden="true" size={14} /> {t("Share now")}
        </button>
        <button type="button" disabled={busy} onClick={() => setPicking((open) => !open)} aria-expanded={picking} className={button}>
          <CalendarClock aria-hidden="true" size={14} /> {post.scheduledFor ? t("Change time") : t("Schedule")}
        </button>
        {post.scheduledFor && (
          <button type="button" disabled={busy} onClick={() => void update({ publish: "draft" }, () => t("Moved to drafts"))} className={button}>
            <FileText aria-hidden="true" size={14} /> {t("Move to drafts")}
          </button>
        )}
      </div>
      {picking && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="datetime-local"
            value={when}
            min={earliest}
            onChange={(event) => setWhen(event.target.value)}
            aria-label={t("Share on")}
            className="rounded-lg border border-(--border) bg-(--background) px-2 py-1 text-xs text-(--text-primary)"
          />
          <button type="button" disabled={busy} onClick={schedule} className={button}>
            {t("Save")}
          </button>
        </div>
      )}
    </div>
  );
}
