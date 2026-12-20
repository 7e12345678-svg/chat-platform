"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

import { SuggestionList } from "@/components/friends/FriendSuggestions";
import { Avatar } from "@/components/ui/Avatar";
import {
  friendActions,
  getRelationship,
  type Relationship,
} from "@/lib/friends/friend-actions";
import type { FriendsOverview } from "@/lib/friends/friends";
import { formatStatus, getInitial, type Profile } from "@/lib/profiles/profile";
import { t } from "@/lib/i18n";

/* ============================================================
 * TYPES
 * ============================================================ */

export type FriendsTab = "friends" | "requests" | "blocked" | "add";

export interface FriendsDialogProps {
  open: boolean;
  onClose: () => void;
  /** Loaded by the page (null while loading). */
  overview: FriendsOverview | null;
  /** Called after every successful action so the page reloads. */
  onChanged: () => void;
  /** Open a 1:1 chat. Resolves with an error message, or nothing. */
  onMessage?: (user: Profile) => Promise<string | void>;
  isOnline?: (userId: string) => boolean;
  initialTab?: FriendsTab;
}

type SearchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; results: Profile[] }
  | { status: "error"; message: string };

const SEARCH_DEBOUNCE_MS = 300;

/* ============================================================
 * COMPONENT
 * ============================================================ */

/**
 * Friends, friend requests, blocked people and "add friend"
 * search. Rendered only while open, so state resets each time.
 */
export function FriendsDialog(props: FriendsDialogProps) {
  if (!props.open) {
    return null;
  }

  return <FriendsDialogContent {...props} />;
}

function FriendsDialogContent({
  onClose,
  overview,
  onChanged,
  onMessage,
  isOnline,
  initialTab,
}: FriendsDialogProps) {
  const [tab, setTab] = useState<FriendsTab>(
    initialTab ?? (overview?.incoming.length ? "requests" : "friends"),
  );
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SearchState>({ status: "idle" });

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  /* ----------------------------------------------------------
   * Escape closes; the search field gets focus on "add".
   * ---------------------------------------------------------- */

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyKey) {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, busyKey]);

  useEffect(() => {
    if (tab === "add") {
      searchInputRef.current?.focus();
    }
  }, [tab]);

  /* ----------------------------------------------------------
   * Debounced people search (same API as "New message").
   * ---------------------------------------------------------- */

  useEffect(() => {
    const trimmed = query.trim();

    if (!trimmed) {
      return;
    }

    const controller = new AbortController();

    const timeoutId = setTimeout(() => {
      setSearch({ status: "loading" });

      fetch(`/api/users/search?q=${encodeURIComponent(trimmed)}`, {
        signal: controller.signal,
      })
        .then(async (response) => {
          const result = await response.json().catch(() => null);

          if (!response.ok || !result?.success) {
            throw new Error(result?.message || t("Search failed"));
          }

          setSearch({
            status: "done",
            results: Array.isArray(result.data) ? result.data : [],
          });
        })
        .catch((searchError: unknown) => {
          if (controller.signal.aborted) {
            return;
          }

          setSearch({
            status: "error",
            message:
              searchError instanceof Error
                ? searchError.message
                : t("Search failed"),
          });
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [query]);

  /* ----------------------------------------------------------
   * Actions
   * ---------------------------------------------------------- */

  const run = async (key: string, action: () => Promise<string | null | void>) => {
    if (busyKey) {
      return;
    }

    setBusyKey(key);
    setError(null);

    const message = await action();

    setBusyKey(null);

    if (message) {
      setError(message);
      return;
    }

    onChanged();
  };

  const handleMessage = async (user: Profile) => {
    if (!onMessage || busyKey) {
      return;
    }

    setBusyKey(`message:${user.id}`);
    setError(null);

    const message = await onMessage(user);

    setBusyKey(null);

    if (message) {
      setError(message);
    }
  };

  const friends = overview?.friends ?? [];
  const incoming = overview?.incoming ?? [];
  const outgoing = overview?.outgoing ?? [];
  const blocked = overview?.blocked ?? [];

  const tabs: { id: FriendsTab; label: string; count?: number }[] = [
    { id: "friends", label: "Friends", count: friends.length },
    { id: "requests", label: "Requests", count: incoming.length },
    { id: "blocked", label: "Blocked", count: blocked.length },
    { id: "add", label: "Add friend" },
  ];

  /* ----------------------------------------------------------
   * Buttons for one search result, based on our relationship.
   * ---------------------------------------------------------- */

  const renderRelationshipAction = (user: Profile, relationship: Relationship) => {
    switch (relationship.kind) {
      case "friend":
        return <span className="text-xs text-(--text-muted)">{t("Friends")}</span>;
      case "outgoing":
        return (
          <SmallButton
            label={t("Cancel request")}
            busy={busyKey === `cancel:${user.id}`}
            disabled={Boolean(busyKey)}
            onClick={() =>
              void run(`cancel:${user.id}`, () =>
                friendActions.remove(relationship.requestId),
              )
            }
          />
        );
      case "incoming":
        return (
          <SmallButton
            label={t("Accept")}
            primary
            busy={busyKey === `accept:${user.id}`}
            disabled={Boolean(busyKey)}
            onClick={() =>
              void run(`accept:${user.id}`, () =>
                friendActions.accept(relationship.requestId),
              )
            }
          />
        );
      case "blocked":
        return <span className="text-xs text-(--text-muted)">{t("Blocked")}</span>;
      default:
        return (
          <SmallButton
            label={t("Add friend")}
            primary
            busy={busyKey === `add:${user.id}`}
            disabled={Boolean(busyKey)}
            onClick={() =>
              void run(`add:${user.id}`, () => friendActions.sendRequest(user.id))
            }
          />
        );
    }
  };

  const suggestions = (
    <SuggestionList
      renderPerson={(user, detail) => (
        <PersonRow key={user.id} user={user} online={isOnline?.(user.id)} detail={detail}>
          {renderRelationshipAction(user, getRelationship(overview, user.id))}
        </PersonRow>
      )}
    />
  );

  /* ----------------------------------------------------------
   * RENDER
   * ---------------------------------------------------------- */

  return (
    <div
      className="fixed inset-0 z-100 flex items-start justify-center bg-black/60 px-4 pt-[10vh] backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busyKey) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="friends-dialog-title"
        className="flex max-h-[75vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-(--border) bg-(--surface) shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-(--border) px-4 py-3">
          <h2
            id="friends-dialog-title"
            className="text-sm font-semibold text-(--text-primary)"
          >
            {t("Friends")}
          </h2>

          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-lg text-(--text-muted) transition-colors hover:bg-(--surface-hover) hover:text-(--text-primary)"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <div role="tablist" className="flex gap-1 border-b border-(--border) px-3 py-2">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => {
                setTab(item.id);
                setError(null);
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                tab === item.id
                  ? "bg-(--surface-active) text-(--text-primary)"
                  : "text-(--text-secondary) hover:bg-(--surface-hover)"
              }`}
            >
              {t(item.label)}
              {item.count ? (
                <span
                  className={`ml-1.5 rounded-full px-1.5 text-[10px] ${
                    item.id === "requests"
                      ? "bg-(--primary) text-white"
                      : "bg-(--secondary) text-(--text-secondary)"
                  }`}
                >
                  {item.count}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        {error && (
          <p role="alert" className="px-4 pt-3 text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {!overview && tab !== "add" && (
            <EmptyText>{t("Loading…")}</EmptyText>
          )}

          {/* ---------------- Friends ---------------- */}
          {overview && tab === "friends" && (
            <>
              {friends.length === 0 && (
                <>
                  <EmptyText>
                    {t("No friends yet. Use “Add friend” to find people.")}
                  </EmptyText>
                  {suggestions}
                </>
              )}

              {friends.map((friend) => (
                <PersonRow
                  key={friend.id}
                  user={friend}
                  online={isOnline?.(friend.id)}
                >
                  {onMessage && (
                    <SmallButton
                      label={t("Message")}
                      primary
                      busy={busyKey === `message:${friend.id}`}
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleMessage(friend)}
                    />
                  )}
                  <SmallButton
                    label={t("Unfriend")}
                    ariaLabel={`Unfriend ${friend.displayName}`}
                    danger
                    busy={busyKey === `unfriend:${friend.id}`}
                    disabled={Boolean(busyKey)}
                    onClick={() =>
                      void run(`unfriend:${friend.id}`, () =>
                        friendActions.remove(friend.requestId),
                      )
                    }
                  />
                </PersonRow>
              ))}
            </>
          )}

          {/* ---------------- Requests ---------------- */}
          {overview && tab === "requests" && (
            <>
              <SectionLabel>{t("Received")}</SectionLabel>

              {incoming.length === 0 && <EmptyText>{t("No new requests.")}</EmptyText>}

              {incoming.map((request) => (
                <PersonRow key={request.id} user={request.user}>
                  <SmallButton
                    label={t("Accept")}
                    ariaLabel={`Accept ${request.user.displayName}`}
                    primary
                    busy={busyKey === `accept:${request.id}`}
                    disabled={Boolean(busyKey)}
                    onClick={() =>
                      void run(`accept:${request.id}`, () =>
                        friendActions.accept(request.id),
                      )
                    }
                  />
                  <SmallButton
                    label={t("Decline")}
                    ariaLabel={`Decline ${request.user.displayName}`}
                    busy={busyKey === `decline:${request.id}`}
                    disabled={Boolean(busyKey)}
                    onClick={() =>
                      void run(`decline:${request.id}`, () =>
                        friendActions.remove(request.id),
                      )
                    }
                  />
                </PersonRow>
              ))}

              {outgoing.length > 0 && (
                <>
                  <SectionLabel>{t("Sent")}</SectionLabel>

                  {outgoing.map((request) => (
                    <PersonRow key={request.id} user={request.user}>
                      <SmallButton
                        label={t("Cancel")}
                        ariaLabel={t("Cancel request to {name}", { name: request.user.displayName })}
                        busy={busyKey === `cancel:${request.id}`}
                        disabled={Boolean(busyKey)}
                        onClick={() =>
                          void run(`cancel:${request.id}`, () =>
                            friendActions.remove(request.id),
                          )
                        }
                      />
                    </PersonRow>
                  ))}
                </>
              )}
            </>
          )}

          {/* ---------------- Blocked ---------------- */}
          {overview && tab === "blocked" && (
            <>
              {blocked.length === 0 && (
                <EmptyText>{t("You haven’t blocked anyone.")}</EmptyText>
              )}

              {blocked.map((user) => (
                <PersonRow key={user.id} user={user}>
                  <SmallButton
                    label={t("Unblock")}
                    ariaLabel={`Unblock ${user.displayName}`}
                    busy={busyKey === `unblock:${user.id}`}
                    disabled={Boolean(busyKey)}
                    onClick={() =>
                      void run(`unblock:${user.id}`, () =>
                        friendActions.unblock(user.id),
                      )
                    }
                  />
                </PersonRow>
              ))}
            </>
          )}

          {/* ---------------- Add friend ---------------- */}
          {tab === "add" && (
            <div className="space-y-2">
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                placeholder={t("Search by name or @username")}
                aria-label={t("Search people")}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setError(null);

                  if (!event.target.value.trim()) {
                    setSearch({ status: "idle" });
                  }
                }}
                className="h-10 w-full rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none focus:border-(--primary) focus:ring-2 focus:ring-(--primary)/20"
              />

              {!query.trim() && suggestions}

              {search.status === "loading" && <EmptyText>{t("Searching…")}</EmptyText>}

              {search.status === "error" && (
                <p className="px-2 text-sm text-red-400">{search.message}</p>
              )}

              {search.status === "done" && search.results.length === 0 && (
                <EmptyText>{t("No one found.")}</EmptyText>
              )}

              {search.status === "done" &&
                search.results.map((user) => (
                  <PersonRow key={user.id} user={user} online={isOnline?.(user.id)}>
                    {renderRelationshipAction(user, getRelationship(overview, user.id))}
                  </PersonRow>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================
 * SMALL PIECES
 * ============================================================ */

function PersonRow({
  user,
  online,
  detail,
  children,
}: {
  user: Profile;
  online?: boolean;
  /** Second line; default: their status or @username. */
  detail?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-(--surface-hover)">
      <Avatar
        src={user.avatarUrl ?? undefined}
        alt={user.displayName}
        fallback={getInitial(user.displayName)}
        size="md"
        online={online}
      />

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-(--text-primary)">
          {user.displayName}
        </p>
        <p className="truncate text-xs text-(--text-muted)">
          {detail ?? (user.status ? formatStatus(user.status) : `@${user.username}`)}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

function SmallButton({
  label,
  ariaLabel,
  onClick,
  busy,
  disabled,
  primary,
  danger,
}: {
  label: string;
  ariaLabel?: string;
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
  primary?: boolean;
  danger?: boolean;
}) {
  const style = primary
    ? "bg-(--primary) text-white hover:brightness-110"
    : danger
      ? "text-red-400 hover:bg-red-500/10"
      : "border border-(--border) text-(--text-primary) hover:bg-(--surface-hover)";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-busy={busy}
      className={`rounded-lg px-2.5 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${style}`}
    >
      {busy ? "…" : label}
    </button>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-2 pb-1 pt-3 text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
      {children}
    </p>
  );
}

function EmptyText({ children }: { children: React.ReactNode }) {
  return <p className="px-2 py-6 text-center text-sm text-(--text-muted)">{children}</p>;
}
