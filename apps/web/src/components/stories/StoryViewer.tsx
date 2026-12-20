"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, Trash2, Volume2, VolumeX, X } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { getInitial, type Profile } from "@/lib/profiles/profile";
import type { ApiStory, StoryGroup } from "@/lib/stories";
import { STORY_REACTIONS } from "@/lib/chat/story-ref";
import { t, tn } from "@/lib/i18n";

import { formatStoryAge, STORY_BACKGROUND_CLASSES } from "./storyStyles";

export interface StoryViewerEntry {
  user: Profile;
  viewedAt: string;
  reaction?: string | null;
}

export interface StoryViewerProps {
  /** People in order (fixed while the viewer is open). */
  groups: StoryGroup[];
  startUserId: string;
  currentUserId: string;
  onClose: () => void;
  /** A friend's story was shown (mark as seen). */
  onSeen: (storyId: string) => void;
  onDelete: (storyId: string) => Promise<string | null>;
  loadViewers: (storyId: string) => Promise<StoryViewerEntry[]>;
  /** Reply ({ text }) or react ({ emoji }) to a friend's story. Resolves to an error or null. */
  onReply?: (storyId: string, input: { text: string } | { emoji: string }) => Promise<string | null>;
}

const TEXT_DURATION_MS = 5000;
const IMAGE_DURATION_MS = 6000;
/** Video stories without a known length. */
const VIDEO_FALLBACK_MS = 15000;
const TICK_MS = 50;

export function StoryViewer({
  groups,
  startUserId,
  currentUserId,
  onClose,
  onSeen,
  onDelete,
  loadViewers,
  onReply,
}: StoryViewerProps) {
  const [position, setPosition] = useState(() => {
    const groupIndex = Math.max(
      0,
      groups.findIndex((group) => group.user.id === startUserId),
    );
    const group = groups[groupIndex];
    // Start at the first story I haven't seen.
    const storyIndex = Math.max(0, group?.stories.findIndex((story) => !story.viewed) ?? 0);
    return { groupIndex, storyIndex };
  });
  // Stories removed while the viewer is open (deleted by me).
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());

  const visibleGroups = groups
    .map((group) => ({ ...group, stories: group.stories.filter((story) => !removed.has(story.id)) }))
    .filter((group) => group.stories.length > 0);

  const group = visibleGroups[Math.min(position.groupIndex, visibleGroups.length - 1)];
  const story = group?.stories[Math.min(position.storyIndex, group.stories.length - 1)];

  const onSeenRef = useRef(onSeen);
  const reportedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    onSeenRef.current = onSeen;
  });

  const storyId = story?.id;
  const shouldReport = Boolean(story && group && group.user.id !== currentUserId && !story.viewed);

  useEffect(() => {
    if (storyId && shouldReport && !reportedRef.current.has(storyId)) {
      reportedRef.current.add(storyId);
      onSeenRef.current(storyId);
    }
  }, [storyId, shouldReport]);

  const next = () => {
    if (!group) return onClose();

    if (position.storyIndex < group.stories.length - 1) {
      setPosition({ ...position, storyIndex: position.storyIndex + 1 });
    } else if (position.groupIndex < visibleGroups.length - 1) {
      setPosition({ groupIndex: position.groupIndex + 1, storyIndex: 0 });
    } else {
      onClose();
    }
  };

  const previous = () => {
    if (position.storyIndex > 0) {
      setPosition({ ...position, storyIndex: position.storyIndex - 1 });
    } else if (position.groupIndex > 0) {
      const previousGroup = visibleGroups[position.groupIndex - 1];
      setPosition({ groupIndex: position.groupIndex - 1, storyIndex: previousGroup.stories.length - 1 });
    }
  };

  const nextRef = useRef(next);
  const previousRef = useRef(previous);

  useEffect(() => {
    nextRef.current = next;
    previousRef.current = previous;
  });

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowRight") nextRef.current();
      if (event.key === "ArrowLeft") previousRef.current();
    };

    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  if (!group || !story) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Stories of {name}", { name: group.user.displayName })}
      className="fixed inset-0 z-110 flex items-center justify-center bg-black"
    >
      <StoryFrame
        key={story.id}
        group={group}
        story={story}
        index={Math.min(position.storyIndex, group.stories.length - 1)}
        isMine={group.user.id === currentUserId}
        onNext={next}
        onPrevious={previous}
        onClose={onClose}
        onDelete={async () => {
          const failure = await onDelete(story.id);

          if (!failure) {
            setRemoved((current) => new Set(current).add(story.id));
          }

          return failure;
        }}
        loadViewers={() => loadViewers(story.id)}
        onReply={onReply ? (input) => onReply(story.id, input) : undefined}
      />
    </div>
  );
}

/* ============================================================
 * ONE STORY (remounted per story: its own timer + state)
 * ============================================================ */

function StoryFrame({
  group,
  story,
  index,
  isMine,
  onNext,
  onPrevious,
  onClose,
  onDelete,
  loadViewers,
  onReply,
}: {
  group: StoryGroup;
  story: ApiStory;
  index: number;
  isMine: boolean;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
  onDelete: () => Promise<string | null>;
  loadViewers: () => Promise<StoryViewerEntry[]>;
  onReply?: (input: { text: string } | { emoji: string }) => Promise<string | null>;
}) {
  const [elapsed, setElapsed] = useState(0);
  const [replyText, setReplyText] = useState("");
  const [typing, setTyping] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [videoFailed, setVideoFailed] = useState(false);
  const isVideo = story.kind === "video" && Boolean(story.videoUrl) && !videoFailed;
  const [loaded, setLoaded] = useState(story.kind === "text" || !(story.imageUrl || story.videoUrl));
  const [muted, setMuted] = useState(false);
  const [videoLengthMs, setVideoLengthMs] = useState<number | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [held, setHeld] = useState(false);
  const [viewers, setViewers] = useState<StoryViewerEntry[] | null>(null);
  const [showViewers, setShowViewers] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pressStart = useRef(0);

  const duration = isVideo
    ? (videoLengthMs ?? story.durationMs ?? VIDEO_FALLBACK_MS)
    : story.kind === "image"
      ? IMAGE_DURATION_MS
      : TEXT_DURATION_MS;
  const paused = held || showViewers || confirmDelete || !loaded || typing || sending;

  const sendReply = async (input: { text: string } | { emoji: string }) => {
    if (!onReply || sending) return;

    setSending(true);
    setError(null);
    const failure = await onReply(input);
    setSending(false);

    if (failure) {
      setError(failure);
      return;
    }

    setReplyText("");
    setSent("emoji" in input ? input.emoji : t("Reply sent"));
    window.setTimeout(() => setSent(null), 1500);
  };

  const onNextRef = useRef(onNext);

  useEffect(() => {
    onNextRef.current = onNext;
  });

  // Videos play and pause with the story; the progress bar follows the video.
  useEffect(() => {
    const video = videoRef.current;
    if (!isVideo || !video) return;

    if (paused) {
      video.pause();
      return;
    }

    const play = () => Promise.resolve().then(() => video.play());

    play().catch(() => {
      // Autoplay with sound refused: play muted instead.
      video.muted = true;
      setMuted(true);
      play().catch(() => setVideoFailed(true));
    });
  }, [isVideo, paused]);

  useEffect(() => {
    // Videos move on by themselves (ended).
    if (paused || isVideo) return;

    const id = setInterval(() => {
      setElapsed((value) => {
        const updated = value + TICK_MS;

        if (updated >= duration) {
          clearInterval(id);
          // Move on after this render.
          setTimeout(() => onNextRef.current(), 0);
        }

        return Math.min(updated, duration);
      });
    }, TICK_MS);

    return () => clearInterval(id);
  }, [paused, duration, isVideo]);

  const openViewers = async () => {
    setShowViewers(true);

    if (!viewers) {
      setViewers(await loadViewers().catch(() => []));
    }
  };

  return (
    <div className="relative flex h-full w-full max-w-md flex-col overflow-hidden sm:h-[92vh] sm:rounded-2xl">
      {/* ---------- content ---------- */}
      {isVideo ? (
        <div className="absolute inset-0 flex items-center justify-center bg-black">
          <video
            ref={videoRef}
            src={story.videoUrl ?? undefined}
            playsInline
            muted={muted}
            preload="auto"
            aria-label={story.text ?? t("Story by {name}", { name: group.user.displayName })}
            onLoadedData={() => setLoaded(true)}
            onLoadedMetadata={(event) => {
              const seconds = event.currentTarget.duration;
              if (Number.isFinite(seconds) && seconds > 0) setVideoLengthMs(seconds * 1000);
            }}
            onTimeUpdate={(event) => setElapsed(event.currentTarget.currentTime * 1000)}
            onEnded={() => onNextRef.current()}
            onError={() => {
              setVideoFailed(true);
              setLoaded(true);
            }}
            className="max-h-full max-w-full object-contain"
          />
          {story.text && (
            <p className="absolute inset-x-4 bottom-24 rounded-xl bg-black/50 px-3 py-2 text-center text-sm text-white">
              {story.text}
            </p>
          )}
        </div>
      ) : story.kind === "video" ? (
        <div className="absolute inset-0 flex items-center justify-center bg-black">
          <p className="text-sm text-white/60">{t("Media unavailable")}</p>
        </div>
      ) : story.kind === "image" && story.imageUrl ? (
        <div className="absolute inset-0 flex items-center justify-center bg-black">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={story.imageUrl}
            alt={story.text ?? t("Story by {name}", { name: group.user.displayName })}
            onLoad={() => setLoaded(true)}
            onError={() => setLoaded(true)}
            className="max-h-full max-w-full object-contain"
          />
          {story.text && (
            <p className="absolute inset-x-4 bottom-24 rounded-xl bg-black/50 px-3 py-2 text-center text-sm text-white">
              {story.text}
            </p>
          )}
        </div>
      ) : (
        <div className={`absolute inset-0 flex items-center justify-center p-8 ${STORY_BACKGROUND_CLASSES[story.background]}`}>
          <p className="whitespace-pre-wrap break-words text-center text-2xl font-semibold text-white">{story.text}</p>
        </div>
      )}

      {/* ---------- tap zones (hold to pause) ---------- */}
      <div
        className="absolute inset-0 flex"
        onPointerDown={() => {
          pressStart.current = Date.now();
          setHeld(true);
        }}
        onPointerUp={() => setHeld(false)}
        onPointerLeave={() => setHeld(false)}
      >
        <button
          type="button"
          aria-label={t("Previous story")}
          className="h-full w-1/3"
          onClick={() => Date.now() - pressStart.current < 250 && onPrevious()}
        />
        <button
          type="button"
          aria-label={t("Next story")}
          className="h-full w-2/3"
          onClick={() => Date.now() - pressStart.current < 250 && onNext()}
        />
      </div>

      {/* ---------- top bar ---------- */}
      <div className="pointer-events-none relative space-y-2 bg-gradient-to-b from-black/60 to-transparent p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="flex gap-1">
          {group.stories.map((item, itemIndex) => (
            <div key={item.id} className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/30">
              <div
                className="h-full bg-white"
                style={{
                  width:
                    itemIndex < index ? "100%" : itemIndex > index ? "0%" : `${(elapsed / duration) * 100}%`,
                }}
              />
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 text-white">
          <Avatar
            src={group.user.avatarUrl ?? undefined}
            alt={group.user.displayName}
            fallback={getInitial(group.user.displayName)}
            size="sm"
          />
          <span className="text-sm font-semibold">{isMine ? t("Your story") : group.user.displayName}</span>
          <span className="text-xs text-white/70">{formatStoryAge(story.createdAt)}</span>
          {isVideo && (
            <button
              type="button"
              aria-label={muted ? t("Turn sound on") : t("Turn sound off")}
              aria-pressed={!muted}
              onClick={() => setMuted((value) => !value)}
              className="pointer-events-auto ml-auto rounded-full p-1.5 hover:bg-white/10"
            >
              {muted ? <VolumeX aria-hidden="true" size={20} /> : <Volume2 aria-hidden="true" size={20} />}
            </button>
          )}
          <button
            type="button"
            aria-label={t("Close stories")}
            onClick={onClose}
            className={[
              "pointer-events-auto rounded-full p-1.5 hover:bg-white/10",
              isVideo ? "" : "ml-auto",
            ].join(" ")}
          >
            <X aria-hidden="true" size={22} />
          </button>
        </div>
      </div>

      {/* ---------- my story: viewers + delete ---------- */}
      {isMine && (
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/70 to-transparent p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-white">
          <button
            type="button"
            onClick={() => void openViewers()}
            className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-sm hover:bg-white/25"
          >
            <Eye aria-hidden="true" size={16} /> {tn(story.viewCount ?? 0, "{n} view", "{n} views")}
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-sm hover:bg-red-500/80"
          >
            <Trash2 aria-hidden="true" size={16} /> {t("Delete")}
          </button>
        </div>
      )}

      {/* ---------- a friend's story: reply + quick reactions ---------- */}
      {!isMine && onReply && (
        <div className="absolute inset-x-0 bottom-0 space-y-2 bg-gradient-to-t from-black/70 to-transparent p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {sent && (
            <p role="status" className="text-center text-sm font-medium text-white">
              {sent.length <= 4 ? <span className="text-4xl">{sent}</span> : sent}
            </p>
          )}

          {error && !confirmDelete && (
            <p role="alert" className="text-center text-xs text-red-300">
              {error}
            </p>
          )}

          <div className="flex justify-center gap-2">
            {STORY_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                disabled={sending}
                aria-label={t("React {emoji}", { emoji })}
                onClick={() => void sendReply({ emoji })}
                className="rounded-full bg-white/10 px-2 py-1 text-2xl transition hover:scale-110 hover:bg-white/20 disabled:opacity-50"
              >
                {emoji}
              </button>
            ))}
          </div>

          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (replyText.trim()) void sendReply({ text: replyText.trim() });
            }}
          >
            <input
              value={replyText}
              maxLength={2000}
              onChange={(event) => setReplyText(event.target.value)}
              onFocus={() => setTyping(true)}
              onBlur={() => setTyping(false)}
              placeholder={t("Reply to {name}...", { name: group.user.displayName })}
              aria-label={t("Reply to story")}
              className="h-10 min-w-0 flex-1 rounded-full border border-white/40 bg-black/30 px-4 text-sm text-white outline-none placeholder:text-white/60 focus:border-white"
            />
            <button
              type="submit"
              disabled={sending || !replyText.trim()}
              className="rounded-full bg-white px-4 text-sm font-semibold text-black disabled:opacity-40"
            >
              {t("Send")}
            </button>
          </form>
        </div>
      )}

      {showViewers && (
        <div className="absolute inset-x-0 bottom-0 max-h-[60%] overflow-y-auto rounded-t-2xl bg-(--surface) p-4 text-(--text-primary)">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">{t("Viewed by")}</h3>
            <button type="button" aria-label={t("Close viewers")} onClick={() => setShowViewers(false)} className="px-2">
              <X aria-hidden="true" size={18} />
            </button>
          </div>
          {viewers === null ? (
            <p className="text-sm text-(--text-muted)">{t("Loading...")}</p>
          ) : viewers.length === 0 ? (
            <p className="text-sm text-(--text-muted)">{t("No views yet")}</p>
          ) : (
            <ul className="space-y-2">
              {viewers.map((viewer) => (
                <li key={viewer.user.id} className="flex items-center gap-2">
                  <Avatar
                    src={viewer.user.avatarUrl ?? undefined}
                    alt={viewer.user.displayName}
                    fallback={getInitial(viewer.user.displayName)}
                    size="sm"
                  />
                  <span className="flex-1 truncate text-sm">{viewer.user.displayName}</span>
                  {viewer.reaction && (
                    <span className="text-lg" aria-label={t("Reacted {emoji}", { emoji: viewer.reaction })}>
                      {viewer.reaction}
                    </span>
                  )}
                  <span className="text-xs text-(--text-muted)">{formatStoryAge(viewer.viewedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {confirmDelete && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 p-6">
          <div className="w-full max-w-xs space-y-3 rounded-2xl bg-(--surface) p-4 text-(--text-primary)">
            <p className="text-sm">{t("Delete this story?")}</p>
            {error && (
              <p role="alert" className="text-sm text-red-400">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-lg px-3 py-1.5 text-sm hover:bg-(--surface-hover)">
                {t("Cancel")}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const failure = await onDelete();
                  if (failure) setError(failure);
                }}
                className="rounded-lg bg-red-500 px-3 py-1.5 text-sm text-white"
              >
                {t("Delete")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
