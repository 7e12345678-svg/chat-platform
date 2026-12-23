"use client";

import { useEffect, useState } from "react";
import { Play, Radio, Trash2, X } from "lucide-react";

import { formatCallDuration } from "@/components/calls/CallOverlay";
import { t, tn } from "@/lib/i18n";
import type { ApiLiveRecording } from "@/lib/live/shared";
import { apiRequest } from "@/lib/posts-client";

export interface LiveRecordingsProps {
  userId: string;
  isMe: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A person's saved lives (30 days), for the "Live videos" tab of a profile. */
export function LiveRecordings({ userId, isMe }: LiveRecordingsProps) {
  const [recordings, setRecordings] = useState<ApiLiveRecording[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<{ title: string; url: string } | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;

    void apiRequest<ApiLiveRecording[]>(`/api/users/${encodeURIComponent(userId)}/lives`, {}, "Could not load live videos").then(
      (result) => {
        if (cancelled) return;

        if (result.ok) {
          setRecordings(result.data);
        } else {
          setRecordings([]);
          setError(result.message);
        }
      },
    );

    return () => {
      cancelled = true;
    };
  }, [userId]);

  const titleOf = (recording: ApiLiveRecording) => recording.title || t("Live video");

  const play = async (recording: ApiLiveRecording) => {
    setError(null);
    const result = await apiRequest<{ url: string; mime: string }>(
      `/api/lives/${encodeURIComponent(recording.id)}/recording`,
      {},
      "Could not open the live video",
    );

    if (result.ok) {
      setPlaying({ title: titleOf(recording), url: result.data.url });
    } else {
      setError(result.message);
    }
  };

  const remove = async (recording: ApiLiveRecording) => {
    if (!window.confirm(t("Delete this live video? This can't be undone."))) return;

    setError(null);
    const result = await apiRequest<null>(
      `/api/lives/${encodeURIComponent(recording.id)}`,
      { method: "DELETE" },
      "Failed to delete the live video",
    );

    if (result.ok) {
      setRecordings((current) => (current ?? []).filter((item) => item.id !== recording.id));
    } else {
      setError(result.message);
    }
  };

  if (recordings === null) {
    return (
      <div className="flex justify-center py-10">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-(--border) border-t-(--primary)" />
      </div>
    );
  }

  return (
    <section aria-label={t("Live videos")} className="space-y-2">
      {error && (
        <p role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {recordings.length === 0 ? (
        <div className="flex flex-col items-center gap-1 py-10 text-center text-sm text-(--text-secondary)">
          <Radio aria-hidden="true" size={28} className="text-(--text-muted)" />
          <p>{t("No live videos yet")}</p>
          {!isMe && <p className="text-xs text-(--text-muted)">{t("Only friends can see live videos")}</p>}
        </div>
      ) : (
        <ul className="divide-y divide-(--border) overflow-hidden rounded-2xl border border-(--border) bg-(--surface)">
          {recordings.map((recording) => {
            const daysLeft = Math.max(1, Math.ceil((Date.parse(recording.expiresAt) - now) / DAY_MS));

            return (
              <li key={recording.id} className="flex items-center gap-2 pr-2">
                <button
                  type="button"
                  onClick={() => void play(recording)}
                  className="flex min-w-0 flex-1 items-center gap-3 px-3 py-3 text-left hover:bg-(--surface-hover)"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-600 text-white">
                    <Play aria-hidden="true" size={18} fill="currentColor" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-(--text-primary)">{titleOf(recording)}</span>
                    <span className="flex flex-wrap gap-x-2 text-xs text-(--text-secondary)">
                      <span>{new Date(recording.startedAt).toLocaleDateString()}</span>
                      <span className="tabular-nums">{formatCallDuration(recording.durationMs / 1000)}</span>
                      <span>{tn(daysLeft, "Deleted in {n} day", "Deleted in {n} days")}</span>
                    </span>
                  </span>
                </button>
                {isMe && (
                  <button
                    type="button"
                    aria-label={t("Delete {title}", { title: titleOf(recording) })}
                    onClick={() => void remove(recording)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-(--text-secondary) hover:bg-(--surface-hover) hover:text-red-600"
                  >
                    <Trash2 aria-hidden="true" size={18} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {playing && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={playing.title}
          className="fixed inset-0 z-110 flex flex-col bg-black pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-white"
        >
          <div className="flex items-center gap-2 p-3">
            <p className="min-w-0 flex-1 truncate font-semibold">{playing.title}</p>
            <button
              type="button"
              aria-label={t("Close")}
              onClick={() => setPlaying(null)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
            >
              <X aria-hidden="true" size={22} />
            </button>
          </div>
          <video src={playing.url} controls playsInline autoPlay className="min-h-0 w-full flex-1 object-contain" />
        </div>
      )}
    </section>
  );
}
