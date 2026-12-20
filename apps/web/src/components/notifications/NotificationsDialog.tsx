"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import {
  disablePush,
  enablePush,
  getPushState,
  type PushState,
} from "@/lib/push-client";
import {
  getNotificationPermission,
  getNotificationSettings,
  playNotificationSound,
  requestNotificationPermission,
  saveNotificationSettings,
  type NotificationPermissionState,
  type NotificationSettings,
} from "@/lib/chat/notifications";
import { friendActions } from "@/lib/friends/friend-actions";
import type { FriendRequest } from "@/lib/friends/friends";
import { t } from "@/lib/i18n";
import type { ActivityKind, ApiActivity } from "@/lib/posts-shared";
import { formatPostTime } from "@/lib/posts-client";
import { getInitial } from "@/lib/profiles/profile";

/* ============================================================
 * TYPES
 * ============================================================ */

export interface UnreadConversationItem {
  id: string;
  name: string;
  avatarUrl?: string | null;
  unreadCount: number;
  preview?: string;
}

export interface NotificationsDialogProps {
  open: boolean;
  onClose: () => void;
  /** Friend requests waiting for me. */
  incomingRequests: FriendRequest[];
  /** Conversations with unread messages. */
  unreadConversations: UnreadConversationItem[];
  onOpenConversation: (conversationId: string) => void;
  /** Called after accepting/declining so the page reloads friends. */
  onFriendsChanged: () => void;
  /** Reactions, comments, mentions and follows (newest first). */
  activity?: ApiActivity[];
  onOpenActivity?: (item: ApiActivity) => void;
}

const ACTIVITY_TEXT: Record<ActivityKind, string> = {
  post_reaction: "reacted {reaction} to your post",
  post_comment: "commented on your post",
  comment_reply: "replied to your comment",
  mention: "mentioned you",
  follow: "started following you",
};

const PERMISSION_TEXT: Record<NotificationPermissionState, string> = {
  granted: "Allowed in this browser",
  denied: "Blocked in browser settings",
  default: "Not allowed yet",
  unsupported: "Not supported in this browser",
};

/* ============================================================
 * COMPONENT
 * ============================================================ */

/**
 * Activity (friend requests + unread chats) and notification
 * settings. Rendered only while open.
 */
const PUSH_TEXT: Record<PushState | "loading", string> = {
  loading: "Checking…",
  on: "On for this device, even when the app is closed",
  off: "Get messages and calls when the app is closed",
  denied: "Blocked in your browser's site settings",
  unsupported: "Not supported here (on iPhone: add to Home Screen first)",
  "not-configured": "Not set up on this server",
};

export function NotificationsDialog(props: NotificationsDialogProps) {
  if (!props.open) {
    return null;
  }

  return <NotificationsDialogContent {...props} />;
}

function NotificationsDialogContent({
  onClose,
  incomingRequests,
  unreadConversations,
  onOpenConversation,
  onFriendsChanged,
  activity = [],
  onOpenActivity,
}: NotificationsDialogProps) {
  const [settings, setSettings] = useState<NotificationSettings>(() =>
    getNotificationSettings(),
  );
  const [permission, setPermission] = useState<NotificationPermissionState>(
    () => getNotificationPermission(),
  );
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pushState, setPushState] = useState<PushState | "loading">("loading");

  useEffect(() => {
    let active = true;

    void getPushState().then((state) => {
      if (active) setPushState(state);
    });

    return () => {
      active = false;
    };
  }, []);

  const handlePushToggle = async (enabled: boolean) => {
    setBusyKey("push");
    setError(null);

    if (enabled) {
      const failure = await enablePush();

      if (failure) {
        setError(failure);
      }
    } else {
      await disablePush();
    }

    setPushState(await getPushState());
    setBusyKey(null);
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  const updateSettings = (next: NotificationSettings) => {
    setSettings(next);
    saveNotificationSettings(next);
  };

  const handleDesktopToggle = async (enabled: boolean) => {
    updateSettings({ ...settings, desktop: enabled });

    if (enabled && permission === "default") {
      setPermission(await requestNotificationPermission());
    }
  };

  const handleSoundToggle = (enabled: boolean) => {
    updateSettings({ ...settings, sound: enabled });

    if (enabled) {
      // Preview, and unlock audio with this user gesture.
      playNotificationSound();
    }
  };

  const runRequestAction = async (
    key: string,
    action: () => Promise<string | null>,
  ) => {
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

    onFriendsChanged();
  };

  const hasActivity =
    incomingRequests.length > 0 || unreadConversations.length > 0 || activity.length > 0;

  return (
    <div
      className="fixed inset-0 z-100 flex items-start justify-center bg-black/60 px-4 pt-[10vh] backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="notifications-dialog-title"
        className="flex max-h-[75vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-(--border) bg-(--surface) shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-(--border) px-4 py-3">
          <h2
            id="notifications-dialog-title"
            className="text-sm font-semibold text-(--text-primary)"
          >
            {t("Notifications")}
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

        <div className="min-h-0 flex-1 overflow-y-auto">
          {/* ---------------- Activity ---------------- */}
          <div className="p-2">
            {!hasActivity && (
              <p className="px-2 py-6 text-center text-sm text-(--text-muted)">
                {t("You’re all caught up.")}
              </p>
            )}

            {error && (
              <p role="alert" className="px-2 pb-2 text-sm text-red-400">
                {error}
              </p>
            )}

            {incomingRequests.length > 0 && (
              <SectionLabel>{t("Friend requests")}</SectionLabel>
            )}

            {incomingRequests.map((request) => (
              <div
                key={request.id}
                className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-(--surface-hover)"
              >
                <Avatar
                  src={request.user.avatarUrl ?? undefined}
                  alt={request.user.displayName}
                  fallback={getInitial(request.user.displayName)}
                  size="md"
                />

                <p className="min-w-0 flex-1 truncate text-sm text-(--text-primary)">
                  <span className="font-medium">{request.user.displayName}</span>
                  <span className="text-(--text-muted)"> wants to be friends</span>
                </p>

                <button
                  type="button"
                  aria-label={`Accept ${request.user.displayName}`}
                  disabled={Boolean(busyKey)}
                  onClick={() =>
                    void runRequestAction(`accept:${request.id}`, () =>
                      friendActions.accept(request.id),
                    )
                  }
                  className="rounded-lg bg-(--primary) px-2.5 py-1 text-xs font-medium text-white transition hover:brightness-110 disabled:opacity-50"
                >
                  {busyKey === `accept:${request.id}` ? "…" : t("Accept")}
                </button>

                <button
                  type="button"
                  aria-label={`Decline ${request.user.displayName}`}
                  disabled={Boolean(busyKey)}
                  onClick={() =>
                    void runRequestAction(`decline:${request.id}`, () =>
                      friendActions.remove(request.id),
                    )
                  }
                  className="rounded-lg border border-(--border) px-2.5 py-1 text-xs font-medium text-(--text-primary) transition hover:bg-(--surface-hover) disabled:opacity-50"
                >
                  {busyKey === `decline:${request.id}` ? "…" : t("Decline")}
                </button>
              </div>
            ))}

            {unreadConversations.length > 0 && (
              <SectionLabel>{t("Unread messages")}</SectionLabel>
            )}

            {unreadConversations.map((conversation) => (
              <button
                key={conversation.id}
                type="button"
                onClick={() => onOpenConversation(conversation.id)}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-(--surface-hover)"
              >
                <Avatar
                  src={conversation.avatarUrl ?? undefined}
                  alt={conversation.name}
                  fallback={getInitial(conversation.name)}
                  size="md"
                />

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-(--text-primary)">
                    {conversation.name}
                  </p>
                  {conversation.preview && (
                    <p className="truncate text-xs text-(--text-muted)">
                      {conversation.preview}
                    </p>
                  )}
                </div>

                <span className="rounded-full bg-(--primary) px-2 py-0.5 text-xs font-semibold text-white">
                  {conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}
                </span>
              </button>
            ))}

            {activity.length > 0 && <SectionLabel>{t("Activity")}</SectionLabel>}

            {activity.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenActivity?.(item)}
                className={[
                  "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-(--surface-hover)",
                  item.read ? "" : "bg-(--primary)/10",
                ].join(" ")}
              >
                <Avatar
                  src={item.actor.avatarUrl ?? undefined}
                  alt={item.actor.displayName}
                  fallback={getInitial(item.actor.displayName)}
                  size="md"
                />

                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm text-(--text-primary)">
                    <span className="font-medium">{item.actor.displayName}</span>{" "}
                    <span className="text-(--text-secondary)">
                      {t(ACTIVITY_TEXT[item.kind], { reaction: item.reaction ?? "❤️" })}
                    </span>
                    {item.preview && item.kind !== "post_reaction" && (
                      <span className="text-(--text-muted)">: {item.preview}</span>
                    )}
                  </p>
                  <p className="text-xs text-(--text-muted)">{formatPostTime(item.createdAt)}</p>
                </div>

                {item.thumbnailUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.thumbnailUrl} alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded-md object-cover" />
                )}
                {!item.read && <span aria-label={t("Unread")} className="h-2 w-2 shrink-0 rounded-full bg-(--primary)" />}
              </button>
            ))}
          </div>

          {/* ---------------- Settings ---------------- */}
          <div className="space-y-3 border-t border-(--border) p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
              {t("Settings")}
            </p>

            <ToggleRow
              id="notify-desktop"
              label={t("Desktop notifications")}
              description={t(PERMISSION_TEXT[permission])}
              checked={settings.desktop}
              disabled={permission === "unsupported"}
              onChange={(checked) => void handleDesktopToggle(checked)}
            />

            {settings.desktop && permission === "default" && (
              <button
                type="button"
                onClick={async () =>
                  setPermission(await requestNotificationPermission())
                }
                className="rounded-lg border border-(--border) px-3 py-1.5 text-xs text-(--text-primary) transition hover:bg-(--surface-hover)"
              >
                {t("Allow notifications in this browser")}
              </button>
            )}

            <ToggleRow
              id="notify-push"
              label={t("Push notifications")}
              description={t(PUSH_TEXT[pushState])}
              checked={pushState === "on"}
              disabled={
                busyKey === "push" ||
                pushState === "loading" ||
                pushState === "unsupported" ||
                pushState === "not-configured" ||
                pushState === "denied"
              }
              onChange={(checked) => void handlePushToggle(checked)}
            />

            <ToggleRow
              id="notify-sound"
              label={t("Sound")}
              description={t("Play a sound for new messages")}
              checked={settings.sound}
              onChange={handleSoundToggle}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================
 * SMALL PIECES
 * ============================================================ */

function ToggleRow({
  id,
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-center justify-between gap-3"
    >
      <span>
        <span className="block text-sm text-(--text-primary)">{label}</span>
        <span className="block text-xs text-(--text-muted)">{description}</span>
      </span>

      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 accent-(--primary)"
      />
    </label>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
      {children}
    </p>
  );
}
