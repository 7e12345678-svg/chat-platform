"use client";

import { useEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";

import { CompanionRow, type CompanionOffer } from "@/components/companion/CompanionRow";
import { Avatar } from "@/components/ui/Avatar";
import { COMPANION_NAME, COMPANION_USERNAME } from "@/lib/companion/shared";
import { t } from "@/lib/i18n";
import { getInitial, type Profile } from "@/lib/profiles/profile";

/* ============================================================
 * TYPES
 * ============================================================ */

/**
 * - direct:      pick one person → open a 1:1 conversation
 * - group:       name + several people → create a group
 * - add-members: several people → add them to the open group
 */
export type ConversationDialogMode = "direct" | "group" | "add-members";

export interface NewConversationDialogProps {
  open: boolean;
  onClose: () => void;
  /** Mode when the dialog opens (default "direct"). */
  initialMode?: ConversationDialogMode;
  /**
   * Each action resolves with an error message to show in the
   * dialog, or with nothing on success (the parent closes it).
   */
  onSelectUser?: (user: Profile) => Promise<string | void>;
  onCreateGroup?: (name: string, users: Profile[]) => Promise<string | void>;
  onAddMembers?: (users: Profile[]) => Promise<string | void>;
  /** People to hide from results (e.g. current group members). */
  excludeUserIds?: string[];
  /** The AI to chat with, above the people. */
  companion?: CompanionOffer;
}

type SearchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; results: Profile[] }
  | { status: "error"; message: string };

const SEARCH_DEBOUNCE_MS = 300;

const TITLES: Record<ConversationDialogMode, string> = {
  direct: "New message",
  group: "New group",
  "add-members": "Add people",
};

/** The AI is on top until something else is typed. */
function matchesCompanion(query: string): boolean {
  const typed = query.trim().replace(/^@/, "").toLowerCase();

  return COMPANION_NAME.toLowerCase().includes(typed) || COMPANION_USERNAME.startsWith(typed);
}

/* ============================================================
 * COMPONENT
 * ============================================================ */

/**
 * Modal for finding people by username or display name.
 * Rendered only while open, so state resets each time.
 */
export function NewConversationDialog(props: NewConversationDialogProps) {
  if (!props.open) {
    return null;
  }

  return <NewConversationDialogContent {...props} />;
}

function NewConversationDialogContent({
  onClose,
  initialMode = "direct",
  onSelectUser,
  onCreateGroup,
  onAddMembers,
  excludeUserIds = [],
  companion,
}: NewConversationDialogProps) {
  const [mode, setMode] = useState<ConversationDialogMode>(initialMode);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SearchState>({ status: "idle" });
  const [groupName, setGroupName] = useState("");
  const [selected, setSelected] = useState<Profile[]>([]);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const isBusy = Boolean(busyUserId) || isSubmitting;
  const isMultiSelect = mode !== "direct";
  const canSwitchMode = initialMode !== "add-members";

  /* ----------------------------------------------------------
   * Focus the first field when opened or when the mode changes.
   * ---------------------------------------------------------- */

  useEffect(() => {
    if (mode === "group") {
      nameInputRef.current?.focus();
    } else {
      searchInputRef.current?.focus();
    }
  }, [mode]);

  /* ----------------------------------------------------------
   * Close with Escape (unless an action is running).
   * ---------------------------------------------------------- */

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isBusy) {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, isBusy]);

  /* ----------------------------------------------------------
   * Debounced search. The AbortController drops responses for
   * queries the user has already changed.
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
        .catch((error: unknown) => {
          if (controller.signal.aborted) {
            return;
          }

          setSearch({
            status: "error",
            message:
              error instanceof Error ? error.message : t("Search failed"),
          });
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [query]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    setActionError(null);

    if (!value.trim()) {
      setSearch({ status: "idle" });
    }
  };

  const switchMode = (nextMode: ConversationDialogMode) => {
    setMode(nextMode);
    setSelected([]);
    setActionError(null);
  };

  /* ----------------------------------------------------------
   * Actions
   * ---------------------------------------------------------- */

  const runAction = async (action: () => Promise<string | void>) => {
    setActionError(null);

    const errorMessage = await action();

    if (errorMessage) {
      setActionError(errorMessage);
    }
  };

  const handleResultClick = async (user: Profile) => {
    if (isBusy) {
      return;
    }

    if (isMultiSelect) {
      setSelected((current) =>
        current.some((item) => item.id === user.id)
          ? current.filter((item) => item.id !== user.id)
          : [...current, user],
      );
      return;
    }

    if (!onSelectUser) {
      return;
    }

    setBusyUserId(user.id);

    try {
      await runAction(() => onSelectUser(user));
    } finally {
      setBusyUserId(null);
    }
  };

  const trimmedGroupName = groupName.trim();

  const canSubmit =
    !isBusy &&
    selected.length > 0 &&
    (mode !== "group" || trimmedGroupName.length > 0);

  const handleSubmit = async () => {
    if (!canSubmit) {
      return;
    }

    setIsSubmitting(true);

    try {
      if (mode === "group" && onCreateGroup) {
        await runAction(() => onCreateGroup(trimmedGroupName, selected));
      } else if (mode === "add-members" && onAddMembers) {
        await runAction(() => onAddMembers(selected));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const hiddenIds = new Set(excludeUserIds);

  const visibleResults =
    search.status === "done"
      ? search.results.filter((user) => !hiddenIds.has(user.id))
      : [];

  /* ----------------------------------------------------------
   * RENDER
   * ---------------------------------------------------------- */

  return (
    <div
      className="fixed inset-0 z-100 flex items-start justify-center bg-black/60 px-4 pt-[12vh] backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-conversation-title"
        className="flex max-h-[76vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-(--border) bg-(--surface) shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-(--border) px-4 py-3">
          <h2
            id="new-conversation-title"
            className="text-sm font-semibold text-(--text-primary)"
          >
            {t(TITLES[mode])}
          </h2>

          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label={t("Close")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-lg text-(--text-muted) transition-colors hover:bg-(--surface-hover) hover:text-(--text-primary) disabled:opacity-40"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        {/* Mode tabs */}
        {canSwitchMode && (
          <div className="flex gap-1 border-b border-(--border) px-4 pt-3 pb-2" role="tablist">
            {(["direct", "group"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={mode === tab}
                disabled={isBusy}
                onClick={() => switchMode(tab)}
                className={[
                  "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                  mode === tab
                    ? "bg-(--surface-active) text-(--text-primary)"
                    : "text-(--text-muted) hover:bg-(--surface-hover) hover:text-(--text-primary)",
                ].join(" ")}
              >
                {tab === "direct" ? t("Message") : t("Group")}
              </button>
            ))}
          </div>
        )}

        {/* Fields */}
        <div className="space-y-3 border-b border-(--border) p-4">
          {mode === "group" && (
            <div>
              <label htmlFor="new-group-name" className="sr-only">
                {t("Group name")}
              </label>
              <input
                ref={nameInputRef}
                id="new-group-name"
                type="text"
                value={groupName}
                maxLength={50}
                onChange={(event) => {
                  setGroupName(event.target.value);
                  setActionError(null);
                }}
                placeholder={t("Group name")}
                autoComplete="off"
                className="h-10 w-full rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none placeholder:text-(--text-muted) focus:border-(--primary) focus:ring-2 focus:ring-(--primary)/20"
              />
            </div>
          )}

          <div>
            <label htmlFor="new-conversation-search" className="sr-only">
              {t("Search people")}
            </label>

            <input
              ref={searchInputRef}
              id="new-conversation-search"
              type="search"
              value={query}
              onChange={(event) => handleQueryChange(event.target.value)}
              placeholder={t("Search by name or @username")}
              autoComplete="off"
              className="h-10 w-full rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none placeholder:text-(--text-muted) focus:border-(--primary) focus:ring-2 focus:ring-(--primary)/20"
            />
          </div>

          {isMultiSelect && selected.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label={t("Selected people")}>
              {selected.map((user) => (
                <li key={user.id}>
                  <button
                    type="button"
                    onClick={() => void handleResultClick(user)}
                    disabled={isBusy}
                    aria-label={`Remove ${user.displayName}`}
                    className="flex items-center gap-1 rounded-full bg-(--primary)/15 py-1 pr-2 pl-2.5 text-xs text-(--text-primary) transition-colors hover:bg-(--primary)/25"
                  >
                    {user.displayName}
                    <span aria-hidden="true" className="text-(--text-muted)">
                      <X aria-hidden="true" size={14} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Results */}
        <div className="min-h-0 flex-1 overflow-y-auto p-2" aria-live="polite">
          {actionError && (
            <p role="alert" className="px-3 py-2 text-sm text-red-400">
              {actionError}
            </p>
          )}

          {companion && mode === "direct" && matchesCompanion(query) && (
            <CompanionRow {...companion} disabled={isBusy} />
          )}

          {search.status === "idle" && (
            <p className="px-3 py-6 text-center text-sm text-(--text-muted)">
              {t("Type a name or username to find people.")}
            </p>
          )}

          {search.status === "loading" && (
            <p className="px-3 py-6 text-center text-sm text-(--text-muted)">
              {t("Searching…")}
            </p>
          )}

          {search.status === "error" && (
            <p role="alert" className="px-3 py-6 text-center text-sm text-red-400">
              {search.message}
            </p>
          )}

          {search.status === "done" && visibleResults.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-(--text-muted)">
              {t("No people found.")}
            </p>
          )}

          {visibleResults.map((user) => {
            const isSelected = selected.some((item) => item.id === user.id);

            return (
              <button
                key={user.id}
                type="button"
                onClick={() => void handleResultClick(user)}
                disabled={isBusy}
                aria-pressed={isMultiSelect ? isSelected : undefined}
                className="flex w-full items-center gap-3 rounded-lg p-2.5 text-left transition-colors hover:bg-(--surface-hover) disabled:cursor-wait disabled:opacity-60"
              >
                <Avatar
                  src={user.avatarUrl ?? undefined}
                  alt={user.displayName}
                  fallback={getInitial(user.displayName)}
                  size="md"
                />

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-(--text-primary)">
                    {user.displayName}
                  </p>
                  <p className="truncate text-xs text-(--text-muted)">
                    @{user.username}
                  </p>
                </div>

                {busyUserId === user.id && (
                  <span className="text-xs text-(--text-muted)">{t("Opening…")}</span>
                )}

                {isMultiSelect && (
                  <span
                    aria-hidden="true"
                    className={[
                      "flex h-5 w-5 items-center justify-center rounded-full border text-xs",
                      isSelected
                        ? "border-(--primary) bg-(--primary) text-white"
                        : "border-(--border)",
                    ].join(" ")}
                  >
                    {isSelected && <Check aria-hidden="true" size={12} strokeWidth={3} />}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Footer (multi-select modes) */}
        {isMultiSelect && (
          <div className="flex items-center justify-end gap-2 border-t border-(--border) px-4 py-3">
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={!canSubmit}
              className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting
                ? mode === "group"
                  ? t("Creating…")
                  : t("Adding…")
                : mode === "group"
                  ? `${t("Create group")}${selected.length ? ` (${selected.length + 1})` : ""}`
                  : `${t("Add")}${selected.length ? ` (${selected.length})` : ""}`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
