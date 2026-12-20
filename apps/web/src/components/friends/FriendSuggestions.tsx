"use client";

import { useEffect, useState, type ReactNode } from "react";

import { Avatar } from "@/components/ui/Avatar";
import { friendActions } from "@/lib/friends/friend-actions";
import { t, tn } from "@/lib/i18n";
import { apiRequest } from "@/lib/posts-client";
import type { FeedPerson } from "@/lib/posts-shared";
import { getInitial, type Profile } from "@/lib/profiles/profile";

/* ============================================================
 * PEOPLE YOU MAY KNOW
 *
 * Friends of friends, followers, then recently active people,
 * so someone who just joined has people to add too.
 *   SuggestionList  rows for the Friends dialog
 *   SuggestionCard  a row of cards for the home feed
 * Both show nothing when there is no one to suggest.
 * ============================================================ */

function useSuggestions(): FeedPerson[] {
  const [people, setPeople] = useState<FeedPerson[]>([]);

  useEffect(() => {
    let cancelled = false;

    void apiRequest<FeedPerson[]>("/api/users/suggestions", {}, "Failed to load suggestions").then((result) => {
      if (!cancelled && result.ok && Array.isArray(result.data)) setPeople(result.data);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return people;
}

/** Why this person is suggested. */
function suggestionDetail(person: FeedPerson): string {
  if (person.mutualCount > 0) return tn(person.mutualCount, "{n} mutual friend", "{n} mutual friends");
  return person.followsMe ? t("Follows you") : `@${person.username}`;
}

export function SuggestionList({
  renderPerson,
}: {
  renderPerson: (person: Profile, detail: string) => ReactNode;
}) {
  const people = useSuggestions();

  if (people.length === 0) return null;

  return (
    <section aria-label={t("People you may know")}>
      <h3 className="px-2 pb-1 pt-3 text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
        {t("People you may know")}
      </h3>
      {people.map((person) => renderPerson(person, suggestionDetail(person)))}
    </section>
  );
}

export interface SuggestionCardProps {
  onOpenProfile: (userId: string) => void;
  onError: (message: string) => void;
  /** A request was sent: reload the friends overview. */
  onFriendsChanged?: () => void;
}

export function SuggestionCard({ onOpenProfile, onError, onFriendsChanged }: SuggestionCardProps) {
  const people = useSuggestions();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sentIds, setSentIds] = useState<string[]>([]);

  if (people.length === 0) return null;

  const add = async (person: FeedPerson) => {
    setBusyId(person.id);
    const failure = await friendActions.sendRequest(person.id);
    setBusyId(null);

    if (failure) {
      onError(t(failure));
      return;
    }

    setSentIds((ids) => [...ids, person.id]);
    onFriendsChanged?.();
  };

  return (
    <section
      aria-label={t("People you may know")}
      className="rounded-2xl border border-(--border) bg-(--surface) p-3"
    >
      <h2 className="text-sm font-semibold text-(--text-primary)">{t("People you may know")}</h2>
      <div className="mt-3 flex gap-3 overflow-x-auto pb-1">
        {people.map((person) => {
          const sent = sentIds.includes(person.id);

          return (
            <div
              key={person.id}
              className="flex w-36 shrink-0 flex-col items-center gap-2 rounded-xl border border-(--border) p-3 text-center"
            >
              <button
                type="button"
                onClick={() => onOpenProfile(person.id)}
                className="flex w-full min-w-0 flex-col items-center gap-2"
              >
                <Avatar
                  src={person.avatarUrl ?? undefined}
                  fallback={getInitial(person.displayName)}
                  size="lg"
                />
                <span className="w-full">
                  <span className="block truncate text-sm font-medium text-(--text-primary)">{person.displayName}</span>
                  <span className="block truncate text-xs text-(--text-muted)">{suggestionDetail(person)}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => void add(person)}
                disabled={sent || busyId !== null}
                aria-label={`${sent ? t("Request sent") : t("Add friend")}: ${person.displayName}`}
                className={[
                  "w-full rounded-lg px-2 py-1.5 text-xs font-semibold disabled:cursor-not-allowed",
                  sent
                    ? "bg-(--surface-hover) text-(--text-secondary)"
                    : "bg-(--primary) text-white hover:brightness-110 disabled:opacity-60",
                ].join(" ")}
              >
                {sent ? t("Request sent") : t("Add friend")}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
