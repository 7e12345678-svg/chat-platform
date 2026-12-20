"use client";

import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { t, tn } from "@/lib/i18n";
import type { ApiPost, FeedPerson, FeedSearchResult } from "@/lib/posts-shared";
import { apiRequest, formatCount } from "@/lib/posts-client";
import { getInitial, type Profile } from "@/lib/profiles/profile";

import { PostGridPane } from "./PostGrid";

/* ============================================================
 * SEARCH (the Explore page)
 *
 * Type to find people, #hashtags and posts. With nothing typed:
 * recent searches, people you may know, popular hashtags and
 * public posts to explore.
 * ============================================================ */

interface SearchProps {
  me: Profile | null;
  /** Showing the posts of one #hashtag. */
  tag: string | null;
  onOpenProfile: (idOrUsername: string) => void;
  onOpenTag: (tag: string) => void;
  onReport: (post: ApiPost) => void;
  onToast: (message: string) => void;
}

/* ---------------- recent searches ---------------- */

export type RecentSearch =
  | { kind: "person"; id: string; username: string; displayName: string; avatarUrl: string | null }
  | { kind: "tag"; tag: string };

const RECENT_KEY = "feed-recent-searches";
const MAX_RECENT = 10;

const recentKey = (item: RecentSearch) => (item.kind === "tag" ? `#${item.tag}` : item.id);

export function readRecentSearches(): RecentSearch[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is RecentSearch =>
            (item?.kind === "tag" && typeof item.tag === "string") ||
            (item?.kind === "person" && typeof item.id === "string" && typeof item.username === "string"),
        )
      : [];
  } catch {
    return [];
  }
}

function writeRecentSearches(items: RecentSearch[]) {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(items.slice(0, MAX_RECENT)));
  } catch {
    // Private mode or full storage: recent searches are optional.
  }
}

/* ---------------- page ---------------- */

export function FeedSearch({ me, tag, onOpenProfile, onOpenTag, onReport, onToast }: SearchProps) {
  const [text, setText] = useState(tag ? `#${tag}` : "");
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<RecentSearch[]>(readRecentSearches);

  // Search 300 ms after the last key press.
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text]);

  const remember = (item: RecentSearch) => {
    const next = [item, ...recent.filter((other) => recentKey(other) !== recentKey(item))].slice(0, MAX_RECENT);
    setRecent(next);
    writeRecentSearches(next);
  };

  const forget = (item: RecentSearch | null) => {
    const next = item ? recent.filter((other) => recentKey(other) !== recentKey(item)) : [];
    setRecent(next);
    writeRecentSearches(next);
  };

  const openPerson = (person: Profile) => {
    remember({ kind: "person", id: person.id, username: person.username, displayName: person.displayName, avatarUrl: person.avatarUrl ?? null });
    onOpenProfile(person.id);
  };

  const openTag = (value: string) => {
    remember({ kind: "tag", tag: value });
    onOpenTag(value);
  };

  const shared = { me, onOpenProfile, onOpenTag, onReport, onToast };
  const showingTag = tag !== null && text === `#${tag}`;

  return (
    <>
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          const value = text.trim();

          // "#tag" + Enter opens that hashtag.
          if (value.startsWith("#")) {
            const name = value.slice(1).toLowerCase();
            if (/^[\p{L}\p{M}\p{N}_]{1,50}$/u.test(name)) openTag(name);
          } else {
            setQuery(value);
          }
        }}
        className="relative"
      >
        <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-(--text-muted)">
          <Search aria-hidden="true" size={18} />
        </span>
        <input
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t("Search people, #hashtags or posts")}
          aria-label={t("Search people, #hashtags or posts")}
          enterKeyHint="search"
          className="h-11 w-full rounded-full border border-(--border) bg-(--surface) pl-10 pr-10 text-sm text-(--text-primary) outline-none focus:border-(--primary)"
        />
        {text && (
          <button
            type="button"
            onClick={() => setText("")}
            aria-label={t("Clear search")}
            className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-(--text-muted) hover:bg-(--surface-hover)"
          >
            <X aria-hidden="true" size={16} />
          </button>
        )}
      </form>

      {showingTag ? (
        <PostGridPane
          key={`tag:${tag}`}
          query={`feed=explore&tag=${encodeURIComponent(tag)}`}
          emptyText={t("No posts with #{tag} yet", { tag })}
          {...shared}
        />
      ) : query ? (
        <SearchResults key={query} query={query} onOpenPerson={openPerson} onOpenTag={openTag} onToast={onToast} shared={shared} />
      ) : (
        <Discover
          recent={recent}
          onOpenPerson={openPerson}
          onOpenRecent={(item) =>
            item.kind === "tag"
              ? openTag(item.tag)
              : openPerson({ id: item.id, username: item.username, displayName: item.displayName, avatarUrl: item.avatarUrl } as Profile)
          }
          onForget={forget}
          onOpenTag={openTag}
          onToast={onToast}
          shared={shared}
        />
      )}
    </>
  );
}

type GridProps = Omit<SearchProps, "tag">;

/* ---------------- results ---------------- */

function SearchResults({
  query,
  onOpenPerson,
  onOpenTag,
  onToast,
  shared,
}: {
  query: string;
  onOpenPerson: (person: Profile) => void;
  onOpenTag: (tag: string) => void;
  onToast: (message: string) => void;
  shared: GridProps;
}) {
  const [result, setResult] = useState<FeedSearchResult | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void apiRequest<FeedSearchResult>(`/api/search/feed?q=${encodeURIComponent(query)}`, {}, "Search failed").then((response) => {
      if (cancelled) return;
      setResult(response.ok ? response.data : { people: [], tags: [] });
      setFailed(!response.ok);
    });

    return () => {
      cancelled = true;
    };
  }, [query]);

  const postsQuery = query.replace(/^[#@]/, "").trim();
  const searchPosts = !query.startsWith("@") && postsQuery.length > 0;

  if (!result) {
    return <Spinner />;
  }

  const nothing = result.people.length === 0 && result.tags.length === 0 && !searchPosts;

  return (
    <div className="space-y-5">
      {failed && <p className="text-sm text-(--text-secondary)">{t("Search failed")}</p>}

      {result.people.length > 0 && (
        <section aria-label={t("People")} className="space-y-1">
          <SectionTitle>{t("People")}</SectionTitle>
          {result.people.map((person) => (
            <PersonRow key={person.id} person={person} onOpen={onOpenPerson} onToast={onToast} />
          ))}
        </section>
      )}

      {result.tags.length > 0 && (
        <section aria-label={t("Hashtags")} className="space-y-1">
          <SectionTitle>{t("Hashtags")}</SectionTitle>
          {result.tags.map((item) => (
            <TagRow key={item.tag} tag={item.tag} postCount={item.postCount} onOpen={onOpenTag} />
          ))}
        </section>
      )}

      {searchPosts && (
        <section aria-label={t("Posts")} className="space-y-2">
          <SectionTitle>{t("Posts")}</SectionTitle>
          <PostGridPane
            key={postsQuery}
            query={`feed=explore&q=${encodeURIComponent(postsQuery)}`}
            emptyText={t("No posts match “{query}”", { query: postsQuery })}
            {...shared}
          />
        </section>
      )}

      {nothing && (
        <p className="py-10 text-center text-sm text-(--text-secondary)">{t("No results for “{query}”", { query })}</p>
      )}
    </div>
  );
}

/* ---------------- nothing typed ---------------- */

function Discover({
  recent,
  onOpenPerson,
  onOpenRecent,
  onForget,
  onOpenTag,
  onToast,
  shared,
}: {
  recent: RecentSearch[];
  onOpenPerson: (person: Profile) => void;
  onOpenRecent: (item: RecentSearch) => void;
  onForget: (item: RecentSearch | null) => void;
  onOpenTag: (tag: string) => void;
  onToast: (message: string) => void;
  shared: GridProps;
}) {
  const [suggestions, setSuggestions] = useState<FeedPerson[]>([]);
  const [popular, setPopular] = useState<FeedSearchResult["tags"]>([]);

  useEffect(() => {
    let cancelled = false;

    void apiRequest<FeedPerson[]>("/api/users/suggestions", {}, "Failed to load suggestions").then((response) => {
      if (!cancelled && response.ok) setSuggestions(response.data);
    });
    void apiRequest<FeedSearchResult>("/api/search/feed?q=", {}, "Search failed").then((response) => {
      if (!cancelled && response.ok) setPopular(response.data.tags);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-5">
      {recent.length > 0 && (
        <section aria-label={t("Recent searches")} className="space-y-1">
          <div className="flex items-center justify-between">
            <SectionTitle>{t("Recent searches")}</SectionTitle>
            <button type="button" onClick={() => onForget(null)} className="text-xs font-medium text-(--primary) hover:underline">
              {t("Clear all")}
            </button>
          </div>
          {recent.map((item) => (
            <div key={recentKey(item)} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onOpenRecent(item)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-(--surface-hover)"
              >
                {item.kind === "tag" ? (
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-(--surface-hover) text-base font-semibold text-(--text-primary)">
                    #
                  </span>
                ) : (
                  <Avatar src={item.avatarUrl ?? undefined} fallback={getInitial(item.displayName)} size="sm" />
                )}
                <span className="min-w-0 truncate text-sm font-medium text-(--text-primary)">
                  {item.kind === "tag" ? `#${item.tag}` : item.displayName}
                  {item.kind === "person" && <span className="ml-1.5 font-normal text-(--text-muted)">@{item.username}</span>}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onForget(item)}
                aria-label={t("Remove from recent searches")}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-(--text-muted) hover:bg-(--surface-hover)"
              >
                <X aria-hidden="true" size={16} />
              </button>
            </div>
          ))}
        </section>
      )}

      {suggestions.length > 0 && (
        <section aria-label={t("People you may know")} className="space-y-1">
          <SectionTitle>{t("People you may know")}</SectionTitle>
          {suggestions.map((person) => (
            <PersonRow key={person.id} person={person} onOpen={onOpenPerson} onToast={onToast} />
          ))}
        </section>
      )}

      {popular.length > 0 && (
        <section aria-label={t("Popular hashtags")} className="space-y-2">
          <SectionTitle>{t("Popular hashtags")}</SectionTitle>
          <div className="flex flex-wrap gap-2">
            {popular.map((item) => (
              <button
                key={item.tag}
                type="button"
                onClick={() => onOpenTag(item.tag)}
                className="rounded-full border border-(--border) bg-(--surface) px-3 py-1.5 text-sm text-(--text-primary) hover:bg-(--surface-hover)"
              >
                #{item.tag}
                <span className="ml-1.5 text-xs text-(--text-muted)">{formatCount(item.postCount)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section aria-label={t("Explore")} className="space-y-2">
        <SectionTitle>{t("Explore")}</SectionTitle>
        <p className="text-xs text-(--text-muted)">{t("Public posts from everyone, and your friends' posts.")}</p>
        <PostGridPane key="explore" query="feed=explore" emptyText={t("No posts to show")} {...shared} />
      </section>
    </div>
  );
}

/* ---------------- rows ---------------- */

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="px-1 text-xs font-semibold uppercase tracking-wide text-(--text-muted)">{children}</h2>;
}

function Spinner() {
  return (
    <div className="flex justify-center py-10">
      <div aria-label={t("Loading")} className="h-7 w-7 animate-spin rounded-full border-2 border-(--border) border-t-(--primary)" />
    </div>
  );
}

function TagRow({ tag, postCount, onOpen }: { tag: string; postCount: number; onOpen: (tag: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(tag)}
      className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-(--surface-hover)"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-(--surface-hover) text-lg font-semibold text-(--text-primary)">
        #
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-(--text-primary)">#{tag}</span>
        <span className="block text-xs text-(--text-muted)">{tn(postCount, "{n} post", "{n} posts")}</span>
      </span>
    </button>
  );
}

function PersonRow({
  person: initial,
  onOpen,
  onToast,
}: {
  person: FeedPerson;
  onOpen: (person: Profile) => void;
  onToast: (message: string) => void;
}) {
  const [person, setPerson] = useState(initial);
  const [busy, setBusy] = useState(false);

  const detail =
    person.mutualCount > 0
      ? tn(person.mutualCount, "{n} mutual friend", "{n} mutual friends")
      : person.followsMe
        ? t("Follows you")
        : `@${person.username}`;

  const toggleFollow = async () => {
    setBusy(true);
    const following = !person.isFollowing;
    const response = await apiRequest<{ following: boolean }>(
      `/api/users/${person.id}/follow`,
      { method: "POST", body: JSON.stringify({ following }) },
      "Could not follow",
    );
    setBusy(false);

    if (response.ok) {
      setPerson({ ...person, isFollowing: response.data.following });
    } else {
      onToast(response.message);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onOpen(person)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-(--surface-hover)"
      >
        <Avatar src={person.avatarUrl ?? undefined} fallback={getInitial(person.displayName)} size="md" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-(--text-primary)">{person.displayName}</span>
          <span className="block truncate text-xs text-(--text-muted)">{detail}</span>
        </span>
      </button>
      <button
        type="button"
        onClick={() => void toggleFollow()}
        disabled={busy}
        aria-pressed={person.isFollowing}
        aria-label={`${person.isFollowing ? t("Following") : person.followsMe ? t("Follow back") : t("Follow")}: ${person.displayName}`}
        className={[
          "shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60",
          person.isFollowing ? "bg-(--surface-hover) text-(--text-primary)" : "bg-(--primary) text-white hover:brightness-110",
        ].join(" ")}
      >
        {person.isFollowing ? t("Following") : person.followsMe ? t("Follow back") : t("Follow")}
      </button>
    </div>
  );
}
