"use client";

import { Radio } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { getInitial, type Profile } from "@/lib/profiles/profile";
import { t } from "@/lib/i18n";
import type { ApiLive, LiveFeed } from "@/lib/live/shared";
import type { StoryFeed, StoryGroup } from "@/lib/stories";

export interface StoriesBarProps {
  feed: StoryFeed;
  me: Profile | null;
  onCreate: () => void;
  /** Open the viewer at this person's stories. */
  onOpen: (userId: string) => void;
  /** Friends who are live now; no Live button until `ready`. */
  lives?: LiveFeed;
  onGoLive?: () => void;
  onWatchLive?: (liveId: string) => void;
}

/** A friend who is live: red ring and a LIVE badge. */
function LiveRing({ live, onClick }: { live: ApiLive; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t("{name} is live", { name: live.host.displayName })}
      className="flex w-16 shrink-0 flex-col items-center gap-1"
    >
      <span className="relative rounded-full bg-red-600 p-[2px]">
        <span className="block rounded-full bg-(--background) p-[2px]">
          <Avatar
            src={live.host.avatarUrl ?? undefined}
            alt={live.host.displayName}
            fallback={getInitial(live.host.displayName)}
            size="md"
          />
        </span>
        <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded bg-red-600 px-1 text-[9px] font-bold leading-tight text-white">
          {t("LIVE")}
        </span>
      </span>
      <span className="w-full truncate text-center text-[11px] text-(--text-secondary)">{live.host.displayName}</span>
    </button>
  );
}

function Ring({ group, label, onClick }: { group: StoryGroup; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label}${group.hasUnseen ? " (new)" : ""}`}
      className="flex w-16 shrink-0 flex-col items-center gap-1"
    >
      <span
        className={[
          "rounded-full p-[2px]",
          group.hasUnseen
            ? "bg-gradient-to-tr from-amber-400 via-pink-500 to-violet-600"
            : "bg-(--border)",
        ].join(" ")}
      >
        <span className="block rounded-full bg-(--background) p-[2px]">
          <Avatar
            src={group.user.avatarUrl ?? undefined}
            alt={group.user.displayName}
            fallback={getInitial(group.user.displayName)}
            size="md"
          />
        </span>
      </span>
      <span className="w-full truncate text-center text-[11px] text-(--text-secondary)">{label}</span>
    </button>
  );
}

/** Row of story circles above the chat list. */
export function StoriesBar({ feed, me, onCreate, onOpen, lives, onGoLive, onWatchLive }: StoriesBarProps) {
  const liveFriends = lives?.ready ? lives.friends : [];

  return (
    <div
      role="region"
      aria-label={t("Stories")}
      className="flex shrink-0 gap-2 overflow-x-auto border-b border-(--border) px-3 py-3"
    >
      {feed.mine ? (
        <div className="relative">
          <Ring group={feed.mine} label={t("Your story")} onClick={() => onOpen(feed.mine!.user.id)} />
          <button
            type="button"
            aria-label={t("Add to your story")}
            onClick={onCreate}
            className="absolute left-10 top-8 flex h-5 w-5 items-center justify-center rounded-full border-2 border-(--background) bg-(--primary) text-xs font-bold text-white"
          >
            +
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={onCreate}
          aria-label={t("Add to your story")}
          className="flex w-16 shrink-0 flex-col items-center gap-1"
        >
          <span className="relative rounded-full p-1">
            <Avatar
              src={me?.avatarUrl ?? undefined}
              alt={me?.displayName ?? t("You")}
              fallback={getInitial(me?.displayName)}
              size="md"
            />
            <span className="absolute bottom-0 right-0 flex h-5 w-5 items-center justify-center rounded-full border-2 border-(--background) bg-(--primary) text-xs font-bold text-white">
              +
            </span>
          </span>
          <span className="w-full truncate text-center text-[11px] text-(--text-secondary)">{t("Add story")}</span>
        </button>
      )}

      {lives?.ready && onGoLive && (
        <button
          type="button"
          onClick={onGoLive}
          aria-label={t("Go live")}
          className="flex w-16 shrink-0 flex-col items-center gap-1"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-red-600 text-white">
            <Radio aria-hidden="true" size={22} />
          </span>
          <span className="w-full truncate text-center text-[11px] text-(--text-secondary)">{t("Live")}</span>
        </button>
      )}

      {liveFriends.map((live) => (
        <LiveRing key={live.id} live={live} onClick={() => onWatchLive?.(live.id)} />
      ))}

      {feed.friends.map((group) => (
        <Ring
          key={group.user.id}
          group={group}
          label={group.user.displayName}
          onClick={() => onOpen(group.user.id)}
        />
      ))}

      {feed.friends.length === 0 && liveFriends.length === 0 && (
        <p className="self-center px-2 text-xs text-(--text-muted)">{t("Friends' stories show up here")}</p>
      )}
    </div>
  );
}
