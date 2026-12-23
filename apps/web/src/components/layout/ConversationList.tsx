"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Archive, Bell, BellOff, Check, ChevronRight, CloudOff, FolderInput, Menu, Newspaper, Pencil, Pin, Search, SearchX, SquarePen, Star, X } from "lucide-react";

import { CompanionRow, type CompanionOffer } from "@/components/companion/CompanionRow";
import { ChatRowsOutline } from "@/components/layout/ChatRowsOutline";
import { Avatar } from "@/components/ui/Avatar";
import { usePullToRefresh } from "@/components/ui/usePullToRefresh";
import { useDraft } from "@/lib/chat/drafts";
import { t } from "@/lib/i18n";
import {
  EMPTY_SETTINGS,
  isMuted,
  type ChatFolder,
  type ChatSettings,
  type SettingsPatch,
} from "@/lib/chat/organize-shared";

/* ============================================================
 * TYPES
 * ============================================================ */

/**
 * One conversation shown in the list (from GET /api/conversations).
 */
interface Conversation {
  id: string;
  name: string;
  preview?: string;
  time?: string;
  fallback: string;
  online?: boolean;
  typing?: boolean;
  /** ISO timestamp of the last activity. */
  updatedAt?: string;
  otherUser?: {
    username: string;
    avatarUrl: string | null;
  } | null;
}

/** "all", "unread", "archived" or a folder id. */
export type ChatTab = string;

/**
 * Props received from the parent page.
 */
export interface ConversationListProps {
  selectedConversationId: string;
  /** false: the selected chat isn't showing (a phone back on this list). */
  isChatOnScreen?: boolean;
  onSelectConversation: (conversationId: string) => void;
  unreadCounts: Record<string, number>;
  /** Unread messages that @mention me, per conversation. */
  mentionCounts?: Record<string, number>;
  lastMessagePreviewByConversation: Record<string, string>;
  lastMessageTimeByConversation: Record<string, string>;
  conversations: Conversation[];
  isLoading?: boolean;
  /** The chats couldn't be loaded: say so, and offer this. */
  onRetry?: () => void;
  /**
   * Last activity per conversation in ms (newest message,
   * including ones received after the list was loaded).
   */
  lastActivityByConversation?: Record<string, number>;
  /** Opens the "New message" dialog. */
  onNewConversation?: () => void;
  /** Shown above the search box (the stories bar). */
  header?: React.ReactNode;
  /** My mute / archive / pin / folder settings per chat. */
  settingsByConversation?: Record<string, ChatSettings>;
  folders?: ChatFolder[];
  onUpdateSettings?: (conversationId: string, patch: SettingsPatch) => void;
  onManageFolders?: () => void;
  /** Search inside all messages. */
  onOpenSearch?: () => void;
  onOpenStarred?: () => void;
  /** Phones (no sidebar): open the photo/video feed. */
  onOpenFeed?: () => void;
  /** Phones: open the menu (settings, logout, friends…). */
  onOpenMenu?: () => void;
  /** No chats yet: open friend suggestions. */
  onFindFriends?: () => void;
  /** Without chats yet: offer the AI to chat with. */
  companion?: CompanionOffer;
  /** Pull down on the list (touch) to reload. */
  onRefresh?: () => Promise<unknown>;
}

/* ============================================================
 * HELPERS
 * ============================================================ */

/** Milliseconds since epoch, or null when unknown/invalid. */
function toTimestamp(value?: string | null): number | null {
  if (!value) {
    return null;
  }

  const timestamp = Date.parse(value);

  return Number.isNaN(timestamp) ? null : timestamp;
}

const MUTE_OPTIONS: { label: string; minutes: number }[] = [
  { label: "For 1 hour", minutes: 60 },
  { label: "For 8 hours", minutes: 8 * 60 },
  { label: "For 1 week", minutes: 7 * 24 * 60 },
  { label: "Until I turn it back on", minutes: -1 },
];

const menuItemClass =
  "flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-(--text-primary) hover:bg-(--surface-hover)";

/* ============================================================
 * CHAT MENU (pin / mute / archive / folder)
 * ============================================================ */

function ChatMenu({
  settings,
  folders,
  onUpdate,
  onClose,
}: {
  settings: ChatSettings;
  folders: ChatFolder[];
  onUpdate: (patch: SettingsPatch) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<"main" | "mute" | "folder">("main");
  const muted = isMuted(settings);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);

    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [onClose]);

  const choose = (patch: SettingsPatch) => {
    onUpdate(patch);
    onClose();
  };

  return (
    <div
      ref={ref}
      role="menu"
      className="absolute right-2 top-12 z-30 w-56 overflow-hidden rounded-lg border border-(--border) bg-(--surface) py-1 shadow-xl"
    >
      {view === "main" && (
        <>
          <button type="button" role="menuitem" className={menuItemClass} onClick={() => choose({ pinned: !settings.pinnedAt })}>
            <Pin aria-hidden="true" size={16} /> {settings.pinnedAt ? t("Unpin") : t("Pin to top")}
          </button>

          {muted ? (
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => choose({ muteMinutes: null })}>
              <Bell aria-hidden="true" size={16} /> {t("Unmute")}
            </button>
          ) : (
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => setView("mute")}>
              <BellOff aria-hidden="true" size={16} /> <span className="flex-1">{t("Mute notifications")}</span>
              <ChevronRight aria-hidden="true" size={14} />
            </button>
          )}

          <button type="button" role="menuitem" className={menuItemClass} onClick={() => setView("folder")}>
            <FolderInput aria-hidden="true" size={16} /> <span className="flex-1">{t("Move to folder")}</span>
            <ChevronRight aria-hidden="true" size={14} />
          </button>

          <button type="button" role="menuitem" className={menuItemClass} onClick={() => choose({ archived: !settings.archivedAt })}>
            <Archive aria-hidden="true" size={16} /> {settings.archivedAt ? t("Unarchive") : t("Archive")}
          </button>
        </>
      )}

      {view === "mute" &&
        MUTE_OPTIONS.map((option) => (
          <button
            key={option.minutes}
            type="button"
            role="menuitem"
            className={menuItemClass}
            onClick={() => choose({ muteMinutes: option.minutes })}
          >
            {t(option.label)}
          </button>
        ))}

      {view === "folder" && (
        <>
          {folders.length === 0 && (
            <p className="px-3 py-2 text-xs text-(--text-muted)">{t("No folders yet")}</p>
          )}

          {folders.map((folder) => (
            <button
              key={folder.id}
              type="button"
              role="menuitem"
              className={menuItemClass}
              onClick={() => choose({ folderId: folder.id })}
            >
              <span className="w-4">{settings.folderId === folder.id && <Check aria-hidden="true" size={16} />}</span>
              {folder.name}
            </button>
          ))}

          {settings.folderId && (
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => choose({ folderId: null })}>
              <X aria-hidden="true" size={16} /> {t("Remove from folder")}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** Text I typed there but didn't send, else the last message. */
function DraftOrPreview({ conversationId, preview }: { conversationId: string; preview?: string }) {
  const draft = useDraft(conversationId);

  return draft ? (
    <>
      <span className="font-medium text-red-400">{t("Draft:")}</span> {draft}
    </>
  ) : (
    preview
  );
}

/* ============================================================
 * COMPONENT
 * ============================================================ */

/**
 * ConversationList
 *
 * Tabs (All / Unread / folders / Archived), pinned chats on
 * top, muted chats with a 🔕 and a grey badge, a per-chat menu
 * (⋯ button or right click).
 */
export function ConversationList({
  conversations,
  isLoading = false,
  onRetry,
  selectedConversationId,
  isChatOnScreen = true,
  onSelectConversation,
  unreadCounts,
  mentionCounts = {},
  lastMessagePreviewByConversation,
  lastMessageTimeByConversation,
  lastActivityByConversation = {},
  onNewConversation,
  header,
  settingsByConversation = {},
  folders = [],
  onUpdateSettings,
  onManageFolders,
  onOpenSearch,
  onOpenStarred,
  onOpenFeed,
  onOpenMenu,
  onFindFriends,
  companion,
  onRefresh,
}: ConversationListProps) {
  const [attachPull, pullIndicator] = usePullToRefresh<HTMLDivElement>(onRefresh);
  const [searchQuery, setSearchQuery] = useState("");
  const [tab, setTab] = useState<ChatTab>("all");
  const [menuFor, setMenuFor] = useState<string | null>(null);

  const settingsOf = (id: string) => settingsByConversation[id] ?? EMPTY_SETTINGS;

  // A deleted folder's tab falls back to "All".
  const activeTab =
    tab === "all" || tab === "unread" || tab === "archived" || folders.some((folder) => folder.id === tab)
      ? tab
      : "all";

  const archivedCount = conversations.filter((conversation) => settingsOf(conversation.id).archivedAt).length;

  /* ==========================================================
   * FILTER + SORT
   * ========================================================== */

  const visibleConversations = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const settingsFor = (id: string) => settingsByConversation[id] ?? EMPTY_SETTINGS;

    const filtered = conversations.filter((conversation) => {
      const settings = settingsFor(conversation.id);

      if (query && !conversation.name.toLowerCase().includes(query)) {
        return false;
      }

      if (activeTab === "archived") {
        return Boolean(settings.archivedAt);
      }

      // Archived chats live only in their tab (but searching finds them).
      if (settings.archivedAt && !query) {
        return false;
      }

      if (activeTab === "unread") {
        return (unreadCounts[conversation.id] ?? 0) > 0 || conversation.id === selectedConversationId;
      }

      if (activeTab !== "all") {
        return settings.folderId === activeTab;
      }

      return true;
    });

    return filtered
      .map((conversation, index) => ({
        conversation,
        index,
        pinned: toTimestamp(settingsFor(conversation.id).pinnedAt),
        activity: lastActivityByConversation[conversation.id] ?? toTimestamp(conversation.updatedAt),
      }))
      .sort((a, b) => {
        // Pinned first (in pin order), then newest activity.
        if (a.pinned !== null || b.pinned !== null) {
          if (a.pinned === null) return 1;
          if (b.pinned === null) return -1;
          return a.pinned - b.pinned;
        }

        if (a.activity === null && b.activity === null) return a.index - b.index;
        if (a.activity === null) return 1;
        if (b.activity === null) return -1;

        return b.activity - a.activity || a.index - b.index;
      })
      .map(({ conversation }) => conversation);
  }, [
    conversations,
    searchQuery,
    activeTab,
    settingsByConversation,
    unreadCounts,
    selectedConversationId,
    lastActivityByConversation,
  ]);

  /* ==========================================================
   * TABS
   * ========================================================== */

  const unreadIn = (predicate: (id: string) => boolean) =>
    conversations.filter((conversation) => predicate(conversation.id) && (unreadCounts[conversation.id] ?? 0) > 0)
      .length;

  const tabs: { id: ChatTab; label: string; badge: number }[] = [
    { id: "all", label: t("All"), badge: 0 },
    { id: "unread", label: t("Unread"), badge: unreadIn((id) => !settingsOf(id).archivedAt) },
    ...folders.map((folder) => ({
      id: folder.id,
      label: folder.name,
      badge: unreadIn((id) => settingsOf(id).folderId === folder.id && !settingsOf(id).archivedAt),
    })),
    ...(archivedCount > 0 || activeTab === "archived"
      ? [{ id: "archived", label: t("Archived"), badge: 0 }]
      : []),
  ];

  const iconButtonClass =
    "rounded-md p-2 text-base leading-none text-(--text-secondary) transition-colors hover:bg-(--surface-hover) hover:text-(--text-primary)";

  /* ==========================================================
   * RENDER
   * ========================================================== */

  return (
    <section className="flex h-full w-full shrink-0 flex-col border-(--border) bg-(--background) md:w-80 md:border-r">
      <header className="flex h-(--header-height) shrink-0 items-center justify-between border-b border-(--border) px-4">
        <div className="flex min-w-0 items-center gap-1">
          {onOpenMenu && (
            <button
              type="button"
              aria-label={t("Menu")}
              title={t("Menu")}
              onClick={onOpenMenu}
              className={`${iconButtonClass} -ml-2 md:hidden`}
            >
              <Menu aria-hidden="true" size={22} />
            </button>
          )}
          <h2 className="truncate text-lg font-semibold text-(--text-primary)">{t("Messages")}</h2>
        </div>

        <div className="flex items-center gap-0.5">
          {onOpenSearch && (
            <button
              type="button"
              aria-label={t("Search all messages")}
              title={t("Search all messages")}
              onClick={onOpenSearch}
              className={iconButtonClass}
            >
              <Search aria-hidden="true" size={20} />
            </button>
          )}

          {onOpenFeed && (
            <button
              type="button"
              aria-label={t("Feed")}
              title={t("Feed")}
              onClick={onOpenFeed}
              className={`${iconButtonClass} md:hidden`}
            >
              <Newspaper aria-hidden="true" size={20} />
            </button>
          )}

          {onOpenStarred && (
            <button
              type="button"
              aria-label={t("Starred messages")}
              title={t("Starred messages")}
              onClick={onOpenStarred}
              className={iconButtonClass}
            >
              <Star aria-hidden="true" size={20} />
            </button>
          )}

          <button
            type="button"
            aria-label={t("New message")}
            title={t("New message")}
            onClick={onNewConversation}
            className={iconButtonClass}
          >
            <SquarePen aria-hidden="true" size={20} />
          </button>
        </div>
      </header>

      {header}

      <div className="shrink-0 px-4 pb-2 pt-3">
        <label htmlFor="conversation-search" className="sr-only">
          {t("Search conversations")}
        </label>

        <input
          id="conversation-search"
          type="search"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder={t("Search chats...")}
          autoComplete="off"
          className="h-10 w-full rounded-lg border border-(--border) bg-(--surface) px-3 text-sm text-(--text-primary) outline-none placeholder:text-(--text-muted) focus:border-(--primary) focus:ring-2 focus:ring-(--primary)/20"
        />
      </div>

      <div
        role="tablist"
        aria-label={t("Chat folders")}
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-(--border) px-3 pb-2"
      >
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={activeTab === item.id}
            onClick={() => setTab(item.id)}
            className={[
              "flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors",
              activeTab === item.id
                ? "bg-(--primary) text-white"
                : "bg-(--surface) text-(--text-secondary) hover:bg-(--surface-hover)",
            ].join(" ")}
          >
            <span className="max-w-28 truncate">{item.label}</span>
            {item.badge > 0 && (
              <span
                className={[
                  "rounded-full px-1.5 text-[10px]",
                  activeTab === item.id ? "bg-white/25" : "bg-(--primary) text-white",
                ].join(" ")}
              >
                {item.badge}
              </span>
            )}
          </button>
        ))}

        {onManageFolders && (
          <button
            type="button"
            aria-label={t("Edit folders")}
            title={t("Edit folders")}
            onClick={onManageFolders}
            className="shrink-0 rounded-full px-2 py-1 text-xs text-(--text-muted) hover:bg-(--surface-hover) hover:text-(--text-primary)"
          >
            <Pencil aria-hidden="true" size={14} />
          </button>
        )}
      </div>

      <div ref={attachPull} className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain p-2">
        {pullIndicator}
        {isLoading ? (
          <div role="status">
            <span className="sr-only">{t("Loading conversations...")}</span>
            <ChatRowsOutline />
          </div>
        ) : onRetry ? (
          <div role="alert" className="px-3 py-8 text-center">
            <CloudOff aria-hidden="true" size={32} className="mx-auto text-(--text-muted)" />
            <p className="mt-2 text-sm font-medium text-(--text-primary)">{t("Couldn't load your chats")}</p>
            <p className="mt-1 text-xs text-(--text-muted)">{t("Check your connection and try again.")}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 rounded-lg bg-(--primary) px-4 py-2 text-sm font-medium text-white hover:brightness-110"
            >
              {t("Try again")}
            </button>
          </div>
        ) : visibleConversations.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <SearchX aria-hidden="true" size={32} className="mx-auto text-(--text-muted)" />

            <p className="mt-2 text-sm font-medium text-(--text-primary)">
              {searchQuery.trim()
                ? t("No conversations found")
                : activeTab === "all"
                  ? t("No conversations yet")
                  : t("Nothing here")}
            </p>

            <p className="mt-1 text-xs text-(--text-muted)">
              {searchQuery.trim()
                ? t("Try searching with another name.")
                : activeTab === "all"
                  ? t("Tap + to message someone.")
                  : activeTab === "unread"
                    ? t("You're all caught up.")
                    : t("Use a chat's ⋯ menu to add it here.")}
            </p>

            {onFindFriends && !searchQuery.trim() && activeTab === "all" && (
              <button
                type="button"
                onClick={onFindFriends}
                className="mt-4 rounded-lg bg-(--primary) px-4 py-2 text-sm font-medium text-white hover:brightness-110"
              >
                {t("Find friends")}
              </button>
            )}

            {companion && !searchQuery.trim() && activeTab === "all" && (
              <CompanionRow {...companion} className="mt-4 border border-(--border)" />
            )}
          </div>
        ) : (
          <div className="space-y-1">
            {visibleConversations.map((conversation) => {
              const settings = settingsOf(conversation.id);
              const muted = isMuted(settings);
              const unreadCount = unreadCounts[conversation.id] ?? 0;
              const lastMessagePreview =
                lastMessagePreviewByConversation[conversation.id] ?? conversation.preview;
              const lastMessageTime = lastMessageTimeByConversation[conversation.id] ?? conversation.time;
              const isSelected = conversation.id === selectedConversationId;

              return (
                <div
                  key={conversation.id}
                  className="group relative"
                  onContextMenu={(event) => {
                    if (!onUpdateSettings) return;
                    event.preventDefault();
                    setMenuFor(conversation.id);
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectConversation(conversation.id)}
                    className={[
                      "flex w-full items-center gap-3 rounded-lg p-2.5 text-left transition-colors duration-150",
                      isSelected ? "bg-(--surface-active) shadow-sm" : "hover:bg-(--surface-hover)",
                    ].join(" ")}
                  >
                    <Avatar
                      src={conversation.otherUser?.avatarUrl ?? undefined}
                      fallback={conversation.fallback}
                      size="md"
                      online={conversation.online}
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p
                          className={[
                            "flex min-w-0 items-center gap-1 text-sm text-(--text-primary)",
                            isSelected ? "font-semibold" : "font-medium",
                          ].join(" ")}
                        >
                          <span className="truncate">{conversation.name}</span>
                          {muted && (
                            <span aria-label={t("Muted")} title={t("Muted")} className="shrink-0 text-(--text-muted)">
                              <BellOff aria-hidden="true" size={13} />
                            </span>
                          )}
                        </p>

                        <span
                          className={[
                            "shrink-0 text-[10px]",
                            unreadCount > 0 && !muted ? "font-medium text-(--primary)" : "text-(--text-muted)",
                          ].join(" ")}
                        >
                          {lastMessageTime}
                        </span>
                      </div>

                      <div className="mt-1 flex items-center justify-between gap-2">
                        <p
                          className={[
                            "truncate text-xs",
                            conversation.typing
                              ? "font-medium text-(--primary)"
                              : unreadCount > 0
                                ? "font-medium text-(--text-primary)"
                                : "text-(--text-secondary)",
                          ].join(" ")}
                        >
                          {conversation.typing ? (
                            t("typing...")
                          ) : (isSelected && isChatOnScreen) || unreadCount > 0 ? (
                            lastMessagePreview
                          ) : (
                            <DraftOrPreview conversationId={conversation.id} preview={lastMessagePreview} />
                          )}
                        </p>

                        <div className="flex shrink-0 items-center gap-1">
                          {(mentionCounts[conversation.id] ?? 0) > 0 && (
                            <span
                              aria-label={t("You were mentioned")}
                              title={t("You were mentioned")}
                              className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-[11px] font-bold text-white"
                            >
                              @
                            </span>
                          )}

                          {unreadCount > 0 ? (
                            <span
                              className={[
                                "flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold text-white",
                                muted ? "bg-(--text-muted)" : "bg-(--primary)",
                              ].join(" ")}
                            >
                              {unreadCount > 99 ? "99+" : unreadCount}
                            </span>
                          ) : (
                            settings.pinnedAt && (
                              <span aria-label={t("Pinned")} title={t("Pinned")} className="text-(--text-muted)">
                                <Pin aria-hidden="true" size={13} className="rotate-45" />
                              </span>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  </button>

                  {onUpdateSettings && (
                    <button
                      type="button"
                      aria-label={t("Chat options")}
                      title={t("Chat options")}
                      onClick={() => setMenuFor((current) => (current === conversation.id ? null : conversation.id))}
                      className="absolute right-1 top-1 hidden rounded-md bg-(--surface) px-1.5 py-0.5 text-xs text-(--text-secondary) shadow-sm hover:text-(--text-primary) focus:block group-hover:block"
                    >
                      ⋯
                    </button>
                  )}

                  {menuFor === conversation.id && onUpdateSettings && (
                    <ChatMenu
                      settings={settings}
                      folders={folders}
                      onUpdate={(patch) => onUpdateSettings(conversation.id, patch)}
                      onClose={() => setMenuFor(null)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
