"use client";

import { useRouter } from "next/navigation";
import type { AuthChangeEvent } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Link, MessagesSquare, Share, WifiOff } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { ChatArea } from "@/components/layout/ChatArea";
import { ConversationList } from "@/components/layout/ConversationList";
import { RightPanel } from "@/components/layout/RightPanel";
import { Sidebar } from "@/components/layout/Sidebar";
import { MobileMenu } from "@/components/layout/MobileMenu";
import { MobileTabBar, type MobileTab } from "@/components/layout/MobileTabBar";
import { useIsDesktop } from "@/components/ui/useIsDesktop";
import type { ConversationDialogMode } from "@/components/chat/NewConversationDialog";
import type { ReportTarget } from "@/components/moderation/ReportDialog";
import type { FeedRoute } from "@/components/feed/FeedView";
import {
  CallOverlay,
  CompanionIntroDialog,
  CreateStoryDialog,
  FeedView,
  FoldersDialog,
  ForwardDialog,
  FriendsDialog,
  GroupCallOverlay,
  ImageViewer,
  LiveHostScreen,
  LiveViewerScreen,
  MessageListDialog,
  NewConversationDialog,
  NotificationsDialog,
  PerformanceReporter,
  preloadParts,
  ProfileSettingsDialog,
  ReportDialog,
  StatusDialog,
  StoryViewer,
} from "./parts";
import { postLink, type ApiActivity, type ApiPost } from "@/lib/posts-shared";
import {
  EMPTY_SETTINGS,
  isMuted,
  type ChatFolder,
  type ChatSettings,
  type SettingsPatch,
} from "@/lib/chat/organize-shared";
import { isCompanion } from "@/lib/companion/shared";
import type { ChatTheme } from "@/lib/chat/chat-themes";
import { ThemeSheet, type ThemeChoice } from "@/components/chat/ThemeSheet";
import { InviteLinkDialog } from "@/components/chat/InviteLinkDialog";
import { JoinGroupDialog } from "@/components/chat/JoinGroupDialog";
import { takeInviteCode } from "@/lib/chat/invite-pending";
import { getLocale, t, tn } from "@/lib/i18n";
import { watchSystemTheme } from "@/lib/theme";
import type { CreateStoryDialogProps } from "@/components/stories/CreateStoryDialog";
import { StoriesBar } from "@/components/stories/StoriesBar";
import type { StoryViewerEntry } from "@/components/stories/StoryViewer";
import type { StoryFeed, StoryGroup } from "@/lib/stories";
import { LIVE_PARAM, type LiveFeed } from "@/lib/live/shared";
import { SUPPORT_PARAM } from "@/lib/support-shared";
import type {
  FriendAction,
  UserStatus,
} from "@/components/layout/RightPanel";
import type { GroupMember } from "@/lib/chat/groups";
import { formatStatus, isUuid, type Profile } from "@/lib/profiles/profile";

import type {
  Message,
  UserPresence,
} from "@/components/layout/ChatArea";

import {
  subscribeToInbox,
  subscribeToFriendRequests,
  subscribeToMembershipChanges,
  subscribeToMessages,
} from "@/lib/chat/realtime";
import type { FriendsTab } from "@/components/friends/FriendsDialog";
import {
  friendActions,
  getRelationship,
} from "@/lib/friends/friend-actions";
import type { FriendsOverview } from "@/lib/friends/friends";
import type { ViewerImage } from "@/components/chat/ImageViewer";
import type { ConversationMedia } from "@/components/layout/RightPanel";
import { subscribeToMemberReads } from "@/lib/chat/realtime";
import { useAutoTranslateSetting } from "@/lib/chat/useAutoTranslate";
import { useCall } from "@/lib/calls/useCall";
import {
  broadcastTyping,
  subscribeToTyping,
} from "@/lib/chat/typing";

import {
  addNewestPage,
  describeMessageForPreview,
  isSharedPostText,
  LOCAL_MESSAGE_PREFIX,
  mapRealtimeMessage,
  needsHydration,
  replaceLocalMessage,
  replaceWithPage,
  upsertMessage,
} from "@/lib/chat/messages";
import type { PollInput } from "@/lib/chat/rich";
import { attempt } from "@/lib/attempt";
import type { MessageLocation } from "@/lib/chat/location";
import { apiRequest, uploadToSignedUrl } from "@/lib/posts-client";
import { clearOfflineData, useOnlineStatus } from "@/lib/offline";
import { registerServiceWorker, syncPushSubscription } from "@/lib/push-client";
import { isImageType, validateAttachment } from "@/lib/chat/attachments";
import { shrinkPhoto } from "@/lib/shrink-photo";
import {
  formatDocumentTitle,
  keepSoundUnlocked,
  playNotificationSound,
  showDesktopNotification,
} from "@/lib/chat/notifications";

import {
  getUnreadIncomingMessageIds,
  markMessagesAsRead,
} from "@/lib/chat/read-status";

import {
  getCurrentUserId,
  subscribeToOnlineUsers,
} from "@/lib/chat/presence";

import {
  getUndeliveredIncomingMessageIds,
  markMessagesAsDelivered,
} from "@/lib/chat/delivery-status";

/* ============================================================
 * TYPES
 * ============================================================ */

type ConversationId = string;

/** Shape returned by GET/POST /api/conversations. */
interface Conversation {
  id: string;
  name: string;
  fallback: string;
  online: boolean;
  kind: "direct" | "group";
  otherUser: Profile | null;
  memberCount?: number;
  unreadCount?: number;
  unreadMentions?: number;
  lastMessage?: {
    id: string;
    text: string;
    senderId: string;
    isMine: boolean;
    createdAt: string;
  } | null;
  updatedAt: string;
  /** My private mute / archive / pin / folder settings. */
  settings?: ChatSettings;
  /** The chat's look, shared by its members (null = normal). */
  theme?: ChatTheme | null;
}

/* ============================================================
 * LAST SEEN
 * ============================================================ */

/**
 * Convert last-seen timestamp into readable text.
 */
const formatLastSeen = (lastSeenAt?: number) => {
  if (!lastSeenAt) {
    return t("Offline");
  }

  const difference = Date.now() - lastSeenAt;

  const seconds = Math.floor(difference / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);

  if (seconds < 60) {
    return t("Last seen just now");
  }

  if (minutes < 60) {
    return tn(minutes, "Last seen {n} minute ago", "Last seen {n} minutes ago");
  }

  if (hours < 24) {
    return tn(hours, "Last seen {n} hour ago", "Last seen {n} hours ago");
  }

  return t("Last seen over a day ago");
};

const LAST_SEEN_REFRESH_INTERVAL = 60 * 1000;

/* ============================================================
 * FETCH CONVERSATIONS
 *
 * GET /api/conversations
 *
 * Pure fetch (no React state) so the initial-load effect can
 * apply the result in a callback and ignore it after unmount.
 * ============================================================ */

/** The session is missing or expired (HTTP 401). */
class AuthRequiredError extends Error {}

/**
 * The API refused a request with a message for the user
 * (e.g. blocked, file too large). Shown as a toast only: not
 * logged with console.error, which opens the dev overlay.
 */
class ApiRequestError extends Error {}

/** With fewer friends than this, the home feed suggests people. */
const SUGGEST_FRIENDS_BELOW = 5;

/** Newest chats whose messages load in the background. */
const PREFETCH_CHATS = 5;
const PREFETCH_DELAY_MS = 1500;

/** Out of sight for this long, Realtime may have lost its connection. */
const LONG_PAUSE_MS = 30_000;

/** "Stopped typing" can get lost: without news for this long, they did. */
const TYPING_SILENCE_MS = 60_000;

/**
 * Throw from inside try/catch in the component: a call instead
 * of a throw statement, which the React Compiler can't compile.
 */
function fail(error: Error): never {
  throw error;
}

/** My chats, and whether the AI can answer (null: the server didn't say). */
const fetchChats = async (): Promise<{ list: Conversation[]; companionReady: boolean | null }> => {
  const response = await fetch("/api/conversations");

  if (response.status === 401) {
    fail(new AuthRequiredError("Authentication required"));
  }

  if (!response.ok) {
    const errorData = await response
      .json()
      .catch(() => null);

    fail(new Error(
      errorData?.message ||
        "Failed to load conversations",
    ));
  }

  const result = await response.json();

  return { list: result.data as Conversation[], companionReady: result.companionReady ?? null };
};

const fetchConversations = async (): Promise<Conversation[]> => (await fetchChats()).list;

/** Unread counts from the server (the open chat counts as read). */
const toUnreadCounts = (
  apiConversations: Conversation[],
  selectedId: string,
): Record<string, number> =>
  Object.fromEntries(
    apiConversations.map((conversation) => [
      conversation.id,
      conversation.id === selectedId ? 0 : (conversation.unreadCount ?? 0),
    ]),
  );

/** Unread @mentions from the server (the open chat counts as read). */
const toMentionCounts = (
  apiConversations: Conversation[],
  selectedId: string,
): Record<string, number> =>
  Object.fromEntries(
    apiConversations.map((conversation) => [
      conversation.id,
      conversation.id === selectedId ? 0 : (conversation.unreadMentions ?? 0),
    ]),
  );

/**
 * The ?c=<conversation id> of a notification link, read once and
 * then removed from the address bar.
 */
const takeRequestedConversationId = (): string | null => {
  if (typeof window === "undefined") {
    return null;
  }

  const url = new URL(window.location.href);
  const id = url.searchParams.get("c");

  if (id === null) {
    return null;
  }

  url.searchParams.delete("c");
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  return id || null;
};

/** Feed page named by a link: /?post=<id> or /?profile=<id>. */
const readFeedRoute = (search: string): FeedRoute | null => {
  const params = new URLSearchParams(search);
  const post = params.get("post");
  const profile = params.get("profile");

  if (post && isUuid(post)) return { kind: "post", id: post };
  if (profile && /^[A-Za-z0-9_-]{1,40}$/.test(profile)) return { kind: "profile", id: profile };
  return null;
};

let requestedFeedRoute: FeedRoute | null | undefined;

/** The ?post / ?profile of a notification link, read once per page load. */
const takeRequestedFeedRoute = (): FeedRoute | null => {
  if (requestedFeedRoute !== undefined || typeof window === "undefined") {
    return requestedFeedRoute ?? null;
  }

  const url = new URL(window.location.href);
  requestedFeedRoute = readFeedRoute(url.search);

  if (requestedFeedRoute) {
    url.searchParams.delete("post");
    url.searchParams.delete("profile");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }

  return requestedFeedRoute;
};

/**
 * The ?live=<id> of a "{name} is live" notification, read once and
 * then removed from the address bar.
 */
const takeRequestedLiveId = (): string | null => {
  if (typeof window === "undefined") {
    return null;
  }

  const url = new URL(window.location.href);
  const id = url.searchParams.get(LIVE_PARAM);

  if (id === null) {
    return null;
  }

  url.searchParams.delete(LIVE_PARAM);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  return isUuid(id) ? id : null;
};

let requestedSupport: boolean | undefined;

/** The ?support=1 of an "answered" notification, read once per page load. */
const takeRequestedSupport = (): boolean => {
  if (requestedSupport === undefined && typeof window !== "undefined") {
    const url = new URL(window.location.href);
    requestedSupport = url.searchParams.has(SUPPORT_PARAM);

    if (requestedSupport) {
      url.searchParams.delete(SUPPORT_PARAM);
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
  }

  return requestedSupport ?? false;
};

let requestedInviteCode: string | null | undefined;

/** A group invite link (/?join=, or remembered at login), read once per page load. */
const takeRequestedInviteCode = (): string | null => {
  if (requestedInviteCode === undefined) {
    requestedInviteCode = typeof window === "undefined" ? null : takeInviteCode();
  }

  return requestedInviteCode;
};

/** Preview text for a notification. */
const describeForNotification = (message: Message): string =>
  describeMessageForPreview(message) ||
  (message.imageUrl !== undefined || message.file !== undefined
    ? `📎 ${t("Attachment")}`
    : t("New message"));

/** Tell the server I have read this conversation up to now. */
const markLastRead = (conversationId: string) => {
  void fetch(
    `/api/conversations/${encodeURIComponent(conversationId)}/read`,
    { method: "POST" },
  ).catch(() => undefined);
};

/** GET the members of a group, or null on failure. */
const fetchGroupMembers = async (
  conversationId: string,
): Promise<GroupMember[] | null> => {
  const response = await fetch(
    `/api/conversations/${encodeURIComponent(conversationId)}/members`,
  );
  const result = await response.json().catch(() => null);

  return response.ok && result?.success
    ? (result.data as GroupMember[])
    : null;
};

/* ============================================================
 * HOME PAGE
 * ============================================================ */

export default function ChatApp() {
  const router = useRouter();

  /** Signed out (here, in another tab, or the session expired). */
  const handleSessionExpired = () => {
    router.replace("/auth/login");
  };

  // The browser client reports SIGNED_OUT when the session ends
  // or can no longer be refreshed: go to login right away.
  useEffect(() => {
    const {
      data: { subscription },
    } = createSupabaseBrowserClient().auth.onAuthStateChange((event: AuthChangeEvent) => {
      if (event === "SIGNED_OUT") {
        void clearOfflineData();
        router.replace("/auth/login");
      }
    });

    return () => subscription.unsubscribe();
  }, [router]);

  /* ==========================================================
   * LAST SEEN REFRESH
   * ========================================================== */

  const [, setLastSeenRefresh] = useState(0);

  useEffect(() => {
    const intervalId = setInterval(() => {
      setLastSeenRefresh((current) => current + 1);
    }, LAST_SEEN_REFRESH_INTERVAL);

    return () => {
      clearInterval(intervalId);
    };
  }, []);

  /* ==========================================================
   * SELECTED CONVERSATION
   * ========================================================== */

  const [
    selectedConversationId,
    setSelectedConversationId,
  ] = useState<ConversationId>("");

  /* ==========================================================
   * MOBILE CHAT NAVIGATION
   * ========================================================== */

  const [
    showMobileChat,
    setShowMobileChat,
  ] = useState(false);

  /** The chat whose info (⋮) is open full screen; below `lg` only. */
  const [infoOpenFor, setInfoOpenFor] = useState<ConversationId | null>(null);

  /** The chat whose theme picker is open. */
  const [themeSheetFor, setThemeSheetFor] = useState<ConversationId | null>(null);

  /** The group whose invite link (and QR code) is open. */
  const [inviteDialogFor, setInviteDialogFor] = useState<ConversationId | null>(null);

  /** An invite link to answer: join the group or not. */
  const [joinCode, setJoinCode] = useState<string | null>(takeRequestedInviteCode);

  /** The live being watched (stories bar, a ?live= link, or its notification). */
  const [watchingLiveId, setWatchingLiveId] = useState<string | null>(takeRequestedLiveId);

  // Phones show the list or the chat, never both.
  const isDesktop = useIsDesktop();

  /** Main page: chats, or the photo/video feed. */
  const [activeView, setActiveView] = useState<"messages" | "feed">(() =>
    takeRequestedFeedRoute() ? "feed" : "messages",
  );

  // A chat behind the feed or the phone's list isn't being read.
  const isChatOnScreen = activeView === "messages" && (isDesktop || showMobileChat);
  const isChatOnScreenRef = useRef(isChatOnScreen);

  useEffect(() => {
    isChatOnScreenRef.current = isChatOnScreen;
  }, [isChatOnScreen]);
  /** Feed page to open; `key` remounts the feed for a new target. */
  const [feedTarget, setFeedTarget] = useState<{ route: FeedRoute; key: number }>(() => ({
    route: takeRequestedFeedRoute() ?? { kind: "home" },
    key: 0,
  }));
  const openFeedRoute = (route: FeedRoute) => {
    setFeedTarget((current) => ({ route, key: current.key + 1 }));
    setActiveView("feed");
  };
  // Only calls state setters, so the first copy never goes stale.
  const openFeedRouteRef = useRef(openFeedRoute);

  // The chat list is loading (true until it is on screen).
  const [isLoadingConversations, setIsLoadingConversations] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  /** "Try again" starts the first load once more. */
  const [loadAttempt, setLoadAttempt] = useState(0);

  /* Feed notifications (reactions, comments, follows…). */
  const [activity, setActivity] = useState<ApiActivity[]>([]);
  const [activityUnread, setActivityUnread] = useState(0);
  const online = useOnlineStatus();
  const reloadActivityRef = useRef<() => void>(() => {});

  // After the chat list, then every minute while the tab is visible.
  useEffect(() => {
    if (isLoadingConversations) return;

    let cancelled = false;

    const load = () => {
      if (document.hidden) return;

      fetch("/api/activity", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((data: { items?: ApiActivity[]; unreadCount?: number } | null) => {
          if (cancelled || !data) return;
          setActivity(data.items ?? []);
          setActivityUnread(data.unreadCount ?? 0);
        })
        .catch(() => {});
    };

    load();
    reloadActivityRef.current = load;
    const timer = window.setInterval(load, 60_000);
    document.addEventListener("visibilitychange", load);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [isLoadingConversations]);

  // Everything else the app may need, while nothing else is going on.
  useEffect(() => (isLoadingConversations ? undefined : preloadParts()), [isLoadingConversations]);

  const openNotifications = () => {
    setIsNotificationsOpen(true);

    if (activityUnread > 0) {
      setActivityUnread(0);
      void fetch("/api/activity", { method: "POST" }).catch(() => {});
    }
  };

  /* ==========================================================
   * MESSAGE STATE
   * ========================================================== */

  /**
   * Messages are loaded from backend API.
   *
   * Start empty instead of using mock messages.
   */
  const [
    messagesByConversation,
    setMessagesByConversation,
  ] = useState<Record<
    ConversationId,
    Message[]
  >>({});

  /* ==========================================================
   * UNREAD COUNTS
   * ========================================================== */

  const [
    unreadCounts,
    setUnreadCounts,
  ] = useState<Record<string, number>>({});

  /* ---------- message history (pages) + pinned ---------- */

  // Older messages exist on the server / a page is loading.
  const [historyByConversation, setHistoryByConversation] = useState<
    Record<string, { hasMore: boolean; loading: boolean }>
  >({});

  // Pinned messages from the server (may be older than what is loaded).
  const [pinnedByConversation, setPinnedByConversation] = useState<
    Record<string, Message[]>
  >({});

  // Unread messages that @mention me, per conversation.
  const [mentionCounts, setMentionCounts] = useState<Record<string, number>>({});

  const addMention = (conversationId: ConversationId) =>
    setMentionCounts((current) => ({
      ...current,
      [conversationId]: (current[conversationId] ?? 0) + 1,
    }));

  const clearMentions = (conversationId: ConversationId) =>
    setMentionCounts((current) =>
      current[conversationId] ? { ...current, [conversationId]: 0 } : current,
    );

  /* ==========================================================
   * NOTIFICATION HELPERS (stable refs for realtime callbacks)
   * ========================================================== */

  // Latest values for realtime callbacks registered once.
  const conversationsRef = useRef<Conversation[]>([]);
  const selectedConversationIdRef = useRef<ConversationId>("");
  const selectConversationRef = useRef<(id: ConversationId) => void>(
    () => undefined,
  );

  /** Desktop notification + sound for an incoming message. */
  const notifyIncomingRef = useRef(
    (conversationId: ConversationId, message: Message, mentionedMe = false) => {
      const conversation = conversationsRef.current.find(
        (item) => item.id === conversationId,
      );

      // Muted chats stay silent, except @mentions.
      if (isMuted(conversation?.settings) && !mentionedMe) {
        return;
      }

      playNotificationSound();

      showDesktopNotification({
        title: mentionedMe
          ? t("You were mentioned in {name}", { name: conversation?.name ?? t("a chat") })
          : (conversation?.name ?? t("New message")),
        body: describeForNotification(message),
        tag: conversationId,
        icon: conversation?.otherUser?.avatarUrl ?? undefined,
        conversationId,
        onClick: () => selectConversationRef.current(conversationId),
      });
    },
  );

  /* ==========================================================
   * TYPING STATE
   * ========================================================== */

  // The other person in the open chat is typing.
  const [
    isTyping,
    setIsTyping,
  ] = useState(false);

  /* ==========================================================
   * REALTIME MESSAGES OF THE OPEN CHAT
   *
   * New ones come from the inbox (further below), which is always
   * connected; changes (status, edits, deletes) from the chat's own
   * channel. Both end up here.
   * ========================================================== */

  const receiveInOpenChatRef = useRef(
    async (rawMessage: Parameters<typeof mapRealtimeMessage>[0], userId: string) => {
      const conversationId = rawMessage.conversation_id;
      let message = mapRealtimeMessage(rawMessage, userId);

      // Someone changed this chat's theme: show it right away.
      if (message.event) {
        refreshThemeRef.current(conversationId);
      }

      // Attachments need signed URLs and replies need a preview:
      // read this message back from the API.
      if (needsHydration(rawMessage)) {
        await attempt(async () => {
          const response = await fetch(
            `/api/conversations/${conversationId}/messages?ids=${encodeURIComponent(rawMessage.id)}`,
          );

          if (response.ok) {
            const result = await response.json();
            const savedMessage = (result.data as Message[]).find((item) => item.id === rawMessage.id);

            if (savedMessage) {
              message = savedMessage;
            }
          }
        }, (error: unknown) => {
          console.error("Failed to hydrate realtime image message:", error);
        });
      }

      const undeliveredMessageIds = getUndeliveredIncomingMessageIds([message]);
      // I may have gone to another chat while it was read back.
      const isOpen = selectedConversationIdRef.current === conversationId;

      // Not seen: the tab is in the background, or the feed covers the
      // chat. Count it as unread and notify. It is marked read when
      // the chat is shown again.
      if (undeliveredMessageIds.length > 0 && (document.hidden || !isChatOnScreenRef.current || !isOpen)) {
        setUnreadCounts((currentCounts) => ({
          ...currentCounts,
          [conversationId]: (currentCounts[conversationId] ?? 0) + 1,
        }));

        const mentionedMe = Boolean(message.mentions?.includes(userId));

        if (mentionedMe) {
          addMention(conversationId);
        }

        notifyIncomingRef.current(conversationId, message, mentionedMe);

        // (On screen, it is marked as read right away instead.)
        void markMessagesAsDelivered(conversationId, undeliveredMessageIds).catch((error) => {
          console.error("Failed to mark message as delivered:", error);
        });
      }

      setMessagesByConversation((currentMessages) => ({
        ...currentMessages,
        [conversationId]: upsertMessage(currentMessages[conversationId] ?? [], message),
      }));

      // What they were typing is here. (In a group, somebody
      // else may still be typing.)
      if (
        isOpen &&
        message.sender === "other" &&
        conversationsRef.current.find((conversation) => conversation.id === conversationId)?.kind === "direct"
      ) {
        setIsTyping(false);
      }
    },
  );

  useEffect(() => {
    if (!selectedConversationId) {
      return;
    }

    let cancelled = false;
    let channel: ReturnType<typeof subscribeToMessages> | null = null;

    void getCurrentUserId().then((userId) => {
      // The effect was already cleaned up.
      if (!userId || cancelled) {
        return;
      }

      channel = subscribeToMessages(selectedConversationId, (realtimeMessage) => {
        if (!cancelled) {
          void receiveInOpenChatRef.current(
            realtimeMessage as unknown as Parameters<typeof mapRealtimeMessage>[0],
            userId,
          );
        }
      });
    });

    return () => {
      cancelled = true;
      channel?.unsubscribe();
    };
  }, [selectedConversationId]);

  /* ==========================================================
   * CONVERSATIONS STATE
   * ========================================================== */

  const [
    conversations,
    setConversations,
  ] = useState<Conversation[]>([]);

  /* ==========================================================
   * USER PRESENCE
   * ========================================================== */

  // App-wide presence: who has the app open right now.
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);

  // When we saw someone go offline (ms), newer than the
  // last_seen_at heartbeat stored in their profile.
  const [lastSeenByUser, setLastSeenByUser] = useState<
    Record<string, number>
  >({});

  /* ==========================================================
   * CURRENT USER + GROUP MEMBERS
   * ========================================================== */

  const [profile, setProfile] = useState<Profile | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(takeRequestedSupport);
  // Settings were opened to read an answer from the admins.
  const [isSupportOpen, setIsSupportOpen] = useState(takeRequestedSupport);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isStatusOpen, setIsStatusOpen] = useState(false);

  const [membersByConversation, setMembersByConversation] = useState<
    Record<ConversationId, GroupMember[]>
  >({});

  // Bumped to reload the open group's members.
  const [membersVersion, setMembersVersion] = useState(0);

  /* ==========================================================
   * NEW CONVERSATION DIALOG
   * ========================================================== */

  // null = closed.
  const [dialogMode, setDialogMode] =
    useState<ConversationDialogMode | null>(null);

  // Can the AI answer? null = not known yet, so it isn't offered.
  const [companionReady, setCompanionReady] = useState<boolean | null>(null);
  const [isCompanionIntroOpen, setIsCompanionIntroOpen] = useState(false);

  /* ==========================================================
   * FRIENDS + NOTIFICATIONS PANELS
   * ========================================================== */

  const [friendsOverview, setFriendsOverview] =
    useState<FriendsOverview | null>(null);
  // Bumped to reload /api/friends.
  const [friendsVersion, setFriendsVersion] = useState(0);
  // null = closed.
  const [friendsTab, setFriendsTab] = useState<FriendsTab | null>(null);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);

  const refreshFriends = () => setFriendsVersion((version) => version + 1);

  /* ==========================================================
   * FORWARD + PHOTO VIEWER
   * ========================================================== */

  // Message being forwarded (null = dialog closed).
  const [forwardingMessage, setForwardingMessage] = useState<Message | null>(null);
  /** A feed post being shared to chats. */
  const [sharingPost, setSharingPost] = useState<ApiPost | null>(null);
  /** The feed page on screen (for the mobile tab bar). */
  const [feedRoute, setFeedRoute] = useState<FeedRoute>({ kind: "home" });
  // Message id of the photo open in the viewer.
  const [viewerImageId, setViewerImageId] = useState<string | null>(null);

  /* ==========================================================
   * VOICE / VIDEO CALLS (1:1, WebRTC)
   * ========================================================== */

  const {
    call,
    groupCall,
    startCall,
    acceptCall,
    declineCall,
    hangUp,
    toggleMute,
    toggleCamera,
    toggleScreenShare,
    startGroupCall,
    joinGroupCall,
    leaveGroupCall,
    toggleGroupMute,
    toggleGroupCamera,
    toggleGroupScreenShare,
  } = useCall(profile?.id ?? null, {
    // A finished 1:1 call shows up in the chat right away.
    onCallLogged: (conversationId, message) => {
      setMessagesByConversation((current) =>
        current[conversationId]
          ? {
              ...current,
              [conversationId]: upsertMessage(current[conversationId], message as Message),
            }
          : current,
      );
    },
  });

  const reportCallError = (errorMessage: string | null) => {
    if (errorMessage) {
      setToast(errorMessage);
    }
  };

  /* ==========================================================
   * TOAST (short error / info messages)
   * ========================================================== */

  const [toast, setToast] = useState<string | null>(null);

  /* ---------- chat organization + reports ---------- */
  const [folders, setFolders] = useState<ChatFolder[]>([]);
  const [isFoldersOpen, setIsFoldersOpen] = useState(false);
  const [starredIds, setStarredIds] = useState<Set<string>>(() => new Set());
  const [messageListMode, setMessageListMode] = useState<"search" | "starred" | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ conversationId: string; messageId: string } | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [storyPrefs, setStoryPrefs] = useState<{ muted: Set<string>; hidden: Set<string> }>(() => ({
    muted: new Set(),
    hidden: new Set(),
  }));

  // false while the tab is in the background.
  const [isPageVisible, setIsPageVisible] = useState(true);

  useEffect(() => {
    if (!toast) {
      return;
    }

    const timeoutId = setTimeout(() => setToast(null), 4000);

    return () => clearTimeout(timeoutId);
  }, [toast]);

  const typingChannelRef = useRef<
  ReturnType<typeof subscribeToTyping> | null
>(null);
const currentUserIdRef = useRef<string | null>(null);

  /* ==========================================================
   * INBOX (all conversations)
   *
   * Every new message. One for the open chat goes to REALTIME
   * MESSAGES OF THE OPEN CHAT; everywhere else:
   * - a brand-new direct chat someone started with me
   *   → reload the conversation list so it appears
   * - a message in another chat → update its preview, unread
   *   count, and mark it delivered
   * Refs keep the latest values without resubscribing.
   * ========================================================== */

  // Kept current further below, see CATCH UP.
  const catchUpRef = useRef<() => void>(() => undefined);

  const knownConversationIdsRef = useRef<Set<ConversationId>>(
    new Set(),
  );

  useEffect(() => {
    selectedConversationIdRef.current = selectedConversationId;
  }, [selectedConversationId]);

  useEffect(() => {
    knownConversationIdsRef.current = new Set(
      conversations.map((conversation) => conversation.id),
    );
    conversationsRef.current = conversations;
  }, [conversations]);


  useEffect(() => {
    let cancelled = false;
    let channel: ReturnType<typeof subscribeToInbox> | null = null;

    void getCurrentUserId().then((userId) => {
      if (!userId || cancelled) {
        return;
      }

      channel = subscribeToInbox((realtimeMessage) => {
        if (cancelled) {
          return;
        }

        const rawMessage = realtimeMessage as unknown as Parameters<
          typeof mapRealtimeMessage
        >[0];
        const conversationId = rawMessage.conversation_id;

        if (conversationId === selectedConversationIdRef.current) {
          void receiveInOpenChatRef.current(rawMessage, userId);
          return;
        }

        const message = mapRealtimeMessage(rawMessage, userId);

        if (message.event) {
          refreshThemeRef.current(conversationId);
        }

        setMessagesByConversation((currentMessages) => ({
          ...currentMessages,
          [conversationId]: upsertMessage(
            currentMessages[conversationId] ?? [],
            message,
          ),
        }));

        const undeliveredIds =
          getUndeliveredIncomingMessageIds([message]);

        if (undeliveredIds.length > 0) {
          setUnreadCounts((currentCounts) => ({
            ...currentCounts,
            [conversationId]:
              (currentCounts[conversationId] ?? 0) + 1,
          }));

          const mentionedMe = Boolean(message.mentions?.includes(userId));

          if (mentionedMe) {
            addMention(conversationId);
          }

          notifyIncomingRef.current(conversationId, message, mentionedMe);

          void markMessagesAsDelivered(
            conversationId,
            undeliveredIds,
          ).catch((error) => {
            console.error(
              "Failed to mark message as delivered:",
              error,
            );
          });
        }

        if (!knownConversationIdsRef.current.has(conversationId)) {
          // Only reload once per new conversation.
          knownConversationIdsRef.current.add(conversationId);

          fetchConversations()
            .then((apiConversations) => {
              if (!cancelled) {
                setConversations(apiConversations);
                setUnreadCounts(
                  toUnreadCounts(
                    apiConversations,
                    selectedConversationIdRef.current,
                  ),
                );
                setMentionCounts(
                  toMentionCounts(apiConversations, selectedConversationIdRef.current),
                );
              }
            })
            .catch((error) => {
              console.error(
                "Failed to reload conversations:",
                error,
              );
            });
        }
      }, () => catchUpRef.current());

      if (cancelled) {
        channel.unsubscribe();
      }
    });

    return () => {
      cancelled = true;
      channel?.unsubscribe();
    };
  }, []);

  const messagesByConversationRef = useRef(messagesByConversation);
  const historyRef = useRef(historyByConversation);

  useEffect(() => {
    messagesByConversationRef.current = messagesByConversation;
    historyRef.current = historyByConversation;
  });

  /* ==========================================================
   * LOAD MESSAGES
   *
   * GET /api/conversations/:conversationId/messages
   *
   * The newest page. keepOlder: older pages stay when the two
   * connect (nobody is thrown out of what they are reading).
   * ========================================================== */

  const loadMessages = async (
  conversationId: ConversationId,
  { keepOlder }: { keepOlder?: boolean } = {},
): Promise<Message[] | null> => {
  const knownBefore = new Set(
    messagesByConversationRef.current[conversationId]?.map((message) => message.id),
  );

  return attempt(async () => {
    const response = await fetch(
      `/api/conversations/${conversationId}/messages`,
    );

    if (!response.ok) {
      const errorData = await response
        .json()
        .catch(() => null);

      fail(new Error(
        errorData?.message ||
          "Failed to load messages",
      ));
    }

    const result = await response.json();

    const apiMessages =
      result.data as Message[];

    const addTo = (loaded: Message[] = []) =>
      keepOlder ? addNewestPage(loaded, apiMessages) : null;
    const keepsOlder = addTo(messagesByConversationRef.current[conversationId]) !== null;

    setMessagesByConversation(
      (currentMessages) => ({
        ...currentMessages,
        [conversationId]:
          addTo(currentMessages[conversationId]) ??
          replaceWithPage(currentMessages[conversationId] ?? [], apiMessages, knownBefore),
      }),
    );

    if (!keepsOlder) {
      setHistoryByConversation((current) => ({
        ...current,
        [conversationId]: { hasMore: Boolean(result.hasMore), loading: false },
      }));
    }

    if (Array.isArray(result.pinned)) {
      setPinnedByConversation((current) => ({
        ...current,
        [conversationId]: result.pinned as Message[],
      }));
    }

    return apiMessages;
  }, (error: unknown) => {
    console.error(
      "Failed to load messages:",
      error,
    );

    // Stop the placeholders: show what is there.
    setHistoryByConversation((current) =>
      current[conversationId]
        ? current
        : { ...current, [conversationId]: { hasMore: false, loading: false } },
    );

    return null;
  });
};

  /* ==========================================================
   * OLDER MESSAGES (scroll up)
   *
   * Loads the page before the oldest loaded message and puts
   * it in front. Resolves with true if anything was added.
   * ========================================================== */

  /* ==========================================================
   * PWA: service worker + notification clicks
   * ========================================================== */

  useEffect(() => keepSoundUnlocked(), []);

  // selectConversationRef is kept current further below.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) {
      return;
    }

    void registerServiceWorker().then(() => syncPushSubscription());

    const handleWorkerMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; conversationId?: unknown } | null;

      if (data?.type === "open-conversation" && typeof data.conversationId === "string") {
        selectConversationRef.current(data.conversationId);
      }

      const url = (data as { url?: unknown } | null)?.url;

      if (data?.type === "open-url" && typeof url === "string") {
        const search = url.split("?")[1] ?? "";
        const liveId = new URLSearchParams(search).get(LIVE_PARAM);

        // "{name} is live": watch it.
        if (liveId && isUuid(liveId)) {
          setWatchingLiveId(liveId);
          return;
        }

        // The admins answered: Settings → Help & support.
        if (new URLSearchParams(search).has(SUPPORT_PARAM)) {
          setIsSupportOpen(true);
          setIsSettingsOpen(true);
          return;
        }

        const route = readFeedRoute(search);
        if (route) openFeedRouteRef.current(route);
      }
    };

    navigator.serviceWorker.addEventListener("message", handleWorkerMessage);

    return () => {
      navigator.serviceWorker.removeEventListener("message", handleWorkerMessage);
    };
  }, []);

  const loadOlderMessages = async (conversationId: ConversationId): Promise<boolean> => {
    const history = historyRef.current[conversationId];
    const oldest = messagesByConversationRef.current[conversationId]?.[0];

    if (!history?.hasMore || history.loading || !oldest?.createdAt) {
      return false;
    }

    const setLoading = (loading: boolean, hasMore?: boolean) => {
      historyRef.current = {
        ...historyRef.current,
        [conversationId]: { hasMore: hasMore ?? history.hasMore, loading },
      };
      setHistoryByConversation(historyRef.current);
    };

    setLoading(true);
    const before = oldest.createdAt;

    return attempt(async () => {
      const response = await fetch(
        `/api/conversations/${encodeURIComponent(conversationId)}/messages?before=${encodeURIComponent(before)}`,
      );

      if (response.status === 401) {
        handleSessionExpired();
        return false;
      }

      const result = await response.json().catch(() => null);

      if (!response.ok || !result?.success) {
        fail(new Error(result?.message || "Failed to load older messages"));
      }

      const older = result.data as Message[];

      const merged = [
        ...older.filter(
          (message) =>
            !(messagesByConversationRef.current[conversationId] ?? []).some(
              (item) => item.id === message.id,
            ),
        ),
        ...(messagesByConversationRef.current[conversationId] ?? []),
      ];

      messagesByConversationRef.current = {
        ...messagesByConversationRef.current,
        [conversationId]: merged,
      };
      setMessagesByConversation(messagesByConversationRef.current);
      setLoading(false, Boolean(result.hasMore));

      return older.length > 0;
    }, (error: unknown) => {
      console.error("Failed to load older messages:", error);
      setLoading(false);
      setToast("Could not load older messages");
      return false;
    });
  };

  /** Load older pages until a message is present (e.g. a pin). */
  const loadUntilMessage = async (
    conversationId: ConversationId,
    messageId: string,
  ): Promise<boolean> => {
    for (let page = 0; page < 20; page += 1) {
      if (
        messagesByConversationRef.current[conversationId]?.some(
          (message) => message.id === messageId,
        )
      ) {
        return true;
      }

      if (!(await loadOlderMessages(conversationId))) {
        break;
      }
    }

    return Boolean(
      messagesByConversationRef.current[conversationId]?.some(
        (message) => message.id === messageId,
      ),
    );
  };

  /* ==========================================================
   * APPLY LOADED CONVERSATIONS
   *
   * Show the list, pick the selected conversation, and load
   * its initial messages. Phones start on the list: nothing is
   * opened (or marked as read) until it is tapped.
   * ========================================================== */

  const applyLoadedConversations = async (
    apiConversations: Conversation[],
  ) => {
    setConversations(apiConversations);
    setIsLoadingConversations(false);

    const selectedStillExists =
      apiConversations.some(
        (conversation) =>
          conversation.id ===
          selectedConversationId,
      );

    // A notification link (/?c=<id>) picks the chat to open.
    const requestedId = takeRequestedConversationId();
    const requestedExists =
      requestedId !== null &&
      apiConversations.some((conversation) => conversation.id === requestedId);

    const nextConversationId = requestedExists
      ? requestedId
      : selectedStillExists
        ? selectedConversationId
        : isDesktop
          ? apiConversations[0]?.id
          : undefined;

    if (requestedExists) {
      setShowMobileChat(true);
    }

    setUnreadCounts(
      toUnreadCounts(apiConversations, nextConversationId ?? ""),
    );
    setMentionCounts(toMentionCounts(apiConversations, nextConversationId ?? ""));

    if (!nextConversationId) {
      return;
    }

    setSelectedConversationId(
      nextConversationId,
    );

    if (!document.hidden) {
      markLastRead(nextConversationId);
    }

    await loadMessages(
      nextConversationId,
    );
  };

  /* ==========================================================
   * INITIAL DATA LOAD
   *
   * State is only updated in promise callbacks, and ignored
   * once the effect is cleaned up (unmount / StrictMode).
   * ========================================================== */

  // Effect events: read the latest state, never re-run the load.
  const applyInitialConversations = useEffectEvent((apiConversations: Conversation[]) =>
    applyLoadedConversations(apiConversations),
  );
  const goToLogin = useEffectEvent(() => router.replace("/auth/login"));

  useEffect(() => {
    let cancelled = false;

    fetchChats()
      .then((chats) => {
        if (cancelled) {
          return;
        }

        setCompanionReady(chats.companionReady);

        return applyInitialConversations(chats.list);
      })
      .catch((error) => {
        // Expired or invalid session: go back to the login page
        // instead of showing a broken chat screen.
        if (error instanceof AuthRequiredError) {
          if (!cancelled) {
            goToLogin();
          }
          return;
        }

        console.error(
          "Failed to load conversations:",
          error,
        );

        if (!cancelled) {
          setLoadFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingConversations(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [loadAttempt]);

  const retryLoading = () => {
    setLoadFailed(false);
    setIsLoadingConversations(true);
    setLoadAttempt((attempts) => attempts + 1);
  };

  /* ==========================================================
   * ONLINE USERS (app-wide presence)
   *
   * Everyone with the app open joins one presence channel.
   * When someone disappears from it, remember the time as
   * their "last seen".
   * ========================================================== */

  useEffect(() => {
    let cancelled = false;
    let channel: ReturnType<typeof subscribeToOnlineUsers> | null = null;
    let previousOnline = new Set<string>();

    void getCurrentUserId().then((userId) => {
      if (!userId || cancelled) {
        return;
      }

      channel = subscribeToOnlineUsers(userId, (ids) => {
        if (cancelled) {
          return;
        }

        const nextOnline = new Set(ids);
        const wentOffline = [...previousOnline].filter(
          (id) => !nextOnline.has(id),
        );

        previousOnline = nextOnline;
        setOnlineUserIds(ids);

        if (wentOffline.length > 0) {
          const now = Date.now();

          setLastSeenByUser((current) => ({
            ...current,
            ...Object.fromEntries(wentOffline.map((id) => [id, now])),
          }));
        }
      });
    });

    return () => {
      cancelled = true;
      channel?.unsubscribe();
    };
  }, []);

  /* ==========================================================
   * LAST-SEEN HEARTBEAT
   *
   * Saves profiles.last_seen_at about once a minute while the
   * app is on screen, and once more when the tab is closed, so
   * others can see "last seen 5 min ago".
   * ========================================================== */

  useEffect(() => {
    const sendHeartbeat = () => {
      if (document.hidden) return;

      void fetch("/api/profile/heartbeat", { method: "POST" }).catch(
        () => undefined,
      );
    };

    const handlePageHide = () => {
      navigator.sendBeacon?.("/api/profile/heartbeat");
    };

    sendHeartbeat();

    const intervalId = setInterval(sendHeartbeat, 60 * 1000);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, []);

  /* ==========================================================
   * CURRENT USER PROFILE
   * ========================================================== */

  useEffect(() => {
    let cancelled = false;

    fetch("/api/profile")
      .then(async (response) => {
        const result = await response.json().catch(() => null);

        if (!cancelled && response.ok && result?.success && result.data) {
          setProfile(result.data as Profile);
        }
      })
      .catch((error: unknown) => {
        console.error("Failed to load profile:", error);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  /* ==========================================================
   * STORIES
   * ========================================================== */

  const [storyFeed, setStoryFeed] = useState<StoryFeed>({ mine: null, friends: [] });
  /** Friends who are live now; `ready` is false until Live is set up. */
  const [liveFeed, setLiveFeed] = useState<LiveFeed>({ ready: false, mine: null, friends: [] });
  const [isGoingLive, setIsGoingLive] = useState(false);

  const [storyViewer, setStoryViewer] = useState<{ groups: StoryGroup[]; startUserId: string } | null>(null);
  const [isCreateStoryOpen, setIsCreateStoryOpen] = useState(false);

  const reloadStories = async () => {
    return attempt(async () => {
      const response = await fetch("/api/stories");
      const result = await response.json().catch(() => null);

      if (response.ok && result?.success) {
        setStoryFeed(result.data as StoryFeed);
      }
    }, (error: unknown) => {
      console.error("Failed to load stories:", error);
    });
  };

  const reloadLives = async () => {
    return attempt(async () => {
      const response = await fetch("/api/lives");
      const result = await response.json().catch(() => null);

      if (response.ok && result?.success && typeof result.data?.ready === "boolean") {
        setLiveFeed(result.data as LiveFeed);
      }
    }, (error: unknown) => {
      console.error("Failed to load lives:", error);
    });
  };

  // Folders and starred ids (for the ☆ / ★ menu item).
  const myId = profile?.id;

  useEffect(() => {
    if (!myId || isLoadingConversations) return;

    let cancelled = false;

    void (async () => {
      const [foldersResponse, starsResponse, prefsResponse] = await Promise.all([
        fetch("/api/folders", { cache: "no-store" }).catch(() => null),
        fetch("/api/stars", { cache: "no-store" }).catch(() => null),
        fetch("/api/stories/prefs", { cache: "no-store" }).catch(() => null),
      ]);
      const foldersBody = await foldersResponse?.json().catch(() => null);
      const starsBody = await starsResponse?.json().catch(() => null);
      const prefsBody = await prefsResponse?.json().catch(() => null);

      if (cancelled) return;

      if (foldersBody?.success) {
        setFolders(foldersBody.data as ChatFolder[]);
      }

      if (starsBody?.success) {
        setStarredIds(new Set((starsBody.data as { messageId: string }[]).map((hit) => hit.messageId)));
      }

      if (prefsBody?.success) {
        setStoryPrefs({
          muted: new Set(prefsBody.data.mutedUserIds as string[]),
          hidden: new Set(prefsBody.data.hiddenFromUserIds as string[]),
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [myId, isLoadingConversations]);

  const reloadStoriesRef = useRef(reloadStories);
  const reloadLivesRef = useRef(reloadLives);

  useEffect(() => {
    reloadStoriesRef.current = reloadStories;
    reloadLivesRef.current = reloadLives;
  });

  // Load now, then every minute and when the tab comes back.
  useEffect(() => {
    void reloadStoriesRef.current();
    void reloadLivesRef.current();

    const handleVisible = () => {
      if (!document.hidden) {
        void reloadStoriesRef.current();
        void reloadLivesRef.current();
      }
    };
    const intervalId = setInterval(handleVisible, 60_000);

    document.addEventListener("visibilitychange", handleVisible);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisible);
    };
  }, []);

  const openStories = (userId: string) => {
    const groups = [...(storyFeed.mine ? [storyFeed.mine] : []), ...storyFeed.friends];

    if (groups.some((group) => group.user.id === userId)) {
      setStoryViewer({ groups, startUserId: userId });
    }
  };

  const markStorySeen = (storyId: string) => {
    void fetch(`/api/stories/${encodeURIComponent(storyId)}`, { method: "POST" }).catch(() => undefined);

    setStoryFeed((current) => ({
      ...current,
      friends: current.friends.map((group) => {
        const stories = group.stories.map((story) =>
          story.id === storyId ? { ...story, viewed: true } : story,
        );
        return { ...group, stories, hasUnseen: stories.some((story) => !story.viewed) };
      }),
    }));
  };

  const createStory: CreateStoryDialogProps["onCreate"] = async (story, onProgress) => {
    // Videos go straight to storage (signed URL), then the path is posted.
    let videoPath: string | null = null;

    if (story.kind === "video") {
      const prepared = await apiRequest<{ path: string; signedUrl: string }>(
        "/api/stories/upload",
        { method: "POST", body: JSON.stringify({ type: story.file.type, size: story.file.size }) },
        "Could not start the upload",
      );

      if (!prepared.ok) {
        if (prepared.status === 401) {
          handleSessionExpired();
          return t("Your session has expired");
        }

        return prepared.message;
      }

      const uploaded = await attempt(
        () => uploadToSignedUrl(prepared.data.signedUrl, story.file, onProgress).then(() => true),
        () => false,
      );

      if (!uploaded) {
        return t("Upload failed. Please try again.");
      }

      videoPath = prepared.data.path;
    }

    const sendStory = () => {
      if (story.kind === "video") {
        return fetch("/api/stories", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "video", path: videoPath, durationMs: story.durationMs, caption: story.caption }),
        });
      }

      if (story.kind === "image") {
        const form = new FormData();
        form.append("file", story.file);
        form.append("caption", story.caption);
        return fetch("/api/stories", { method: "POST", body: form });
      }

      return fetch("/api/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: story.text, background: story.background }),
      });
    };

    const response = await attempt(sendStory, () => null);

    if (!response) {
      return t("Network error. Please try again.");
    }

    const result = await response.json().catch(() => null);

    if (response.status === 401) {
      handleSessionExpired();
      return t("Your session has expired");
    }

    if (!response.ok || !result?.success) {
      return t(result?.message || "Could not post your story");
    }

    await reloadStories();
    return null;
  };

  /* ==========================================================
   * FRIENDS OVERVIEW (friends, requests, blocked)
   * ========================================================== */

  useEffect(() => {
    let cancelled = false;

    fetch("/api/friends")
      .then(async (response) => {
        const result = await response.json().catch(() => null);

        if (!cancelled && response.ok && result?.success && result.data) {
          setFriendsOverview(result.data as FriendsOverview);
        }
      })
      .catch((error: unknown) => {
        console.error("Failed to load friends:", error);
      });

    return () => {
      cancelled = true;
    };
  }, [friendsVersion]);

  /* ==========================================================
   * FRIEND REQUESTS (realtime)
   *
   * A request sent to me plays the sound and shows a desktop
   * notification; any change reloads the overview.
   * ========================================================== */

  useEffect(() => {
    let cancelled = false;
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    let myId: string | null = null;

    void getCurrentUserId().then((userId) => {
      myId = userId;
    });

    const channel = subscribeToFriendRequests((change) => {
      if (cancelled) {
        return;
      }

      // Several events can arrive together (e.g. block removes
      // the request): reload once.
      if (reloadTimer) {
        clearTimeout(reloadTimer);
      }

      reloadTimer = setTimeout(() => {
        setFriendsVersion((version) => version + 1);
      }, 250);

      if (
        change.eventType === "INSERT" &&
        myId &&
        change.addresseeId === myId
      ) {
        playNotificationSound();
        showDesktopNotification({
          title: t("New friend request"),
          body: t("Someone wants to be your friend"),
          tag: "friend-request",
          onClick: () => setFriendsTab("requests"),
        });
      }
    });

    return () => {
      cancelled = true;

      if (reloadTimer) {
        clearTimeout(reloadTimer);
      }

      channel.unsubscribe();
    };
  }, []);

  /* ==========================================================
   * GROUP MEMBERS (for the open group)
   * ========================================================== */

  const selectedConversationKind = conversations.find(
    (conversation) => conversation.id === selectedConversationId,
  )?.kind;

  useEffect(() => {
    if (!selectedConversationId || selectedConversationKind !== "group") {
      return;
    }

    let cancelled = false;
    const conversationId = selectedConversationId;

    fetchGroupMembers(conversationId)
      .then((members) => {
        if (!cancelled && members) {
          setMembersByConversation((current) => ({
            ...current,
            [conversationId]: members,
          }));
        }
      })
      .catch((error) => {
        console.error("Failed to load members:", error);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedConversationId, selectedConversationKind, membersVersion]);

  /* ==========================================================
   * READ POSITIONS (realtime, open group) → "Seen by"
   * ========================================================== */

  useEffect(() => {
    if (!selectedConversationId || selectedConversationKind !== "group") {
      return;
    }

    const conversationId = selectedConversationId;

    const channel = subscribeToMemberReads(conversationId, (row) => {
      setMembersByConversation((current) => {
        const members = current[conversationId];

        if (!members) {
          return current;
        }

        return {
          ...current,
          [conversationId]: members.map((member) =>
            member.user.id === row.user_id
              ? { ...member, lastReadAt: row.last_read_at }
              : member,
          ),
        };
      });
    });

    return () => {
      void channel.unsubscribe();
    };
  }, [selectedConversationId, selectedConversationKind]);

  /* ==========================================================
   * MEMBERSHIP CHANGES (realtime)
   *
   * Someone added me to a group, or added people to a group I
   * am in: refresh the list (and the open group's members).
   * ========================================================== */

  useEffect(() => {
    let cancelled = false;

    const channel = subscribeToMembershipChanges((member) => {
      if (cancelled) {
        return;
      }

      fetchConversations()
        .then((apiConversations) => {
          if (!cancelled) {
            setConversations(apiConversations);
            setUnreadCounts(
              toUnreadCounts(apiConversations, selectedConversationIdRef.current),
            );
            setMentionCounts(
              toMentionCounts(apiConversations, selectedConversationIdRef.current),
            );
          }
        })
        .catch((error) => {
          console.error("Failed to reload conversations:", error);
        });

      if (member.conversation_id === selectedConversationIdRef.current) {
        setMembersVersion((version) => version + 1);
      }
    });

    return () => {
      cancelled = true;
      channel.unsubscribe();
    };
  }, []);

  /* ==========================================================
   * REALTIME TYPING
   *
   * Listen for typing events from other users.
   * ========================================================== */

  useEffect(() => {
    if (!selectedConversationId) {
      return;
    }

    let cancelled = false;
    let channel: ReturnType<typeof subscribeToTyping> | null = null;
    let silence: number | undefined;

    const setupTyping = async () => {
      const userId = await getCurrentUserId();

      // The conversation changed (or the page unmounted) while
      // we were waiting: do not subscribe to the old channel.
      if (cancelled || !userId) {
        return;
      }

      currentUserIdRef.current = userId;

      channel = subscribeToTyping(
        selectedConversationId,
        userId,
        (remoteIsTyping) => {
          window.clearTimeout(silence);
          setIsTyping(remoteIsTyping);

          if (remoteIsTyping) {
            silence = window.setTimeout(() => setIsTyping(false), TYPING_SILENCE_MS);
          }
        },
      );

      typingChannelRef.current = channel;
    };

    void setupTyping();

    return () => {
      cancelled = true;

      void channel?.unsubscribe();

      if (typingChannelRef.current === channel) {
        typingChannelRef.current = null;
      }

      currentUserIdRef.current = null;

      // Typing state belongs to the previous conversation.
      window.clearTimeout(silence);
      setIsTyping(false);
    };
  }, [selectedConversationId]);

    const handleTypingChange = async (typing: boolean) => {
    // `isTyping` means "the OTHER user is typing" (set by the
    // subscription above). Our own typing is only broadcast.
    const channel = typingChannelRef.current;
    const userId = currentUserIdRef.current;

    if (!channel || !userId) {
      return;
    }

    await broadcastTyping(
      channel,
      userId,
      typing,
    );
  };

  /* ==========================================================
   * SELECT CONVERSATION
   *
   * Load messages every time a conversation is selected.
   * ========================================================== */

  const handleSelectConversation = async (
    conversationId: ConversationId,
  ) => {
    /* ----------------------------------------------------------
     * 1. Set active conversation
     * ---------------------------------------------------------- */

    setSelectedConversationId(
      conversationId,
    );
    setActiveView("messages");
    setIsTyping(false);
    // Phones: open the chat at once. Its messages are already
    // there (prefetched) or arrive in a moment.
    setShowMobileChat(true);

    markLastRead(conversationId);

    /* ----------------------------------------------------------
     * 2. Load messages from backend
     * ---------------------------------------------------------- */

    const loadedMessages =
  await loadMessages(
    conversationId,
  );

if (loadedMessages) {
  await markConversationAsRead(
    conversationId,
    loadedMessages,
  );
}

    /* ----------------------------------------------------------
     * 3. Reset unread count
     * ---------------------------------------------------------- */

    setUnreadCounts(
      (currentCounts) => ({
        ...currentCounts,

        [conversationId]: 0,
      }),
    );
    clearMentions(conversationId);
  };

  /* ==========================================================
   * MOBILE BACK
   * ========================================================== */

  const handleMobileBack = () => {
    setShowMobileChat(false);
    // The chat is closed: new messages in it are unread again.
    setSelectedConversationId("");
    setIsTyping(false);
  };

  /* ==========================================================
   * START CONVERSATION
   *
   * The server creates the one-to-one conversation, or returns
   * the existing one; then it opens.
   * Returns an error message for the dialog, or nothing.
   * ========================================================== */

  const startConversation = async (
    url: string,
    body: object,
  ): Promise<string | void> => {
    return attempt(async () => {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      const result = await response
        .json()
        .catch(() => null);

      if (!response.ok || !result?.success) {
        return (
          result?.message ||
          "Could not start the conversation"
        );
      }

      const conversation = result.data as Conversation;

      setConversations((currentConversations) => [
        conversation,
        ...currentConversations.filter(
          (item) => item.id !== conversation.id,
        ),
      ]);

      setDialogMode(null);
      setIsCompanionIntroOpen(false);

      await handleSelectConversation(conversation.id);
    }, (error: unknown) => {
      console.error(
        "Failed to start conversation:",
        error,
      );

      return "Could not start the conversation";
    });
  };

  const handleStartConversation = (user: Profile) =>
    startConversation("/api/conversations", { userId: user.id });

  /* ==========================================================
   * THE AI TO CHAT WITH
   *
   * The first time, an introduction says what it is. The button
   * in it confirms that the person is 18 or older.
   * ========================================================== */

  const openCompanion = () => {
    const chat = conversations.find((conversation) => isCompanion(conversation.otherUser?.id));

    setDialogMode(null);

    if (chat) {
      void handleSelectConversation(chat.id);
    } else {
      setIsCompanionIntroOpen(true);
    }
  };

  const startCompanion = () =>
    startConversation("/api/companion", { adult: true, language: getLocale() });

  const companion = companionReady === null ? undefined : { ready: companionReady, onOpen: openCompanion };

  /* ==========================================================
   * FRIENDS
   * ========================================================== */

  /** "Message" from the Friends dialog. */
  const handleMessageFriend = async (
    user: Profile,
  ): Promise<string | void> => {
    const errorMessage = await handleStartConversation(user);

    if (!errorMessage) {
      setFriendsTab(null);
    }

    return errorMessage;
  };

  /** Friend / block buttons in the 1:1 info panel. */
  const handleFriendAction = async (
    action: FriendAction,
  ): Promise<string | void> => {
    const otherUser = conversations.find(
      (conversation) => conversation.id === selectedConversationId,
    )?.otherUser;

    if (!otherUser) {
      return;
    }

    const relationship = getRelationship(friendsOverview, otherUser.id);
    const requestId =
      "requestId" in relationship ? relationship.requestId : null;

    let errorMessage: string | null;

    switch (action) {
      case "add":
        errorMessage = await friendActions.sendRequest(otherUser.id);
        break;
      case "block":
        errorMessage = await friendActions.block(otherUser.id);
        break;
      case "unblock":
        errorMessage = await friendActions.unblock(otherUser.id);
        break;
      case "accept":
        errorMessage = requestId
          ? await friendActions.accept(requestId)
          : "Friend request not found";
        break;
      default:
        // cancel / unfriend
        errorMessage = requestId
          ? await friendActions.remove(requestId)
          : "Friend request not found";
    }

    refreshFriends();

    return errorMessage ?? undefined;
  };

  /* ==========================================================
   * GROUPS
   *
   * Each handler returns an error message for the UI, or
   * nothing on success.
   * ========================================================== */

  /** Send JSON and return the parsed body, or an error message. */
  const requestJson = async (
    url: string,
    init: RequestInit,
    fallbackError: string,
  ): Promise<
    { ok: true; data: unknown } | { ok: false; message: string }
  > => {
    return attempt(async () => {
      const response = await fetch(url, {
        ...init,
        // FormData sets its own multipart type.
        headers: init.body && !(init.body instanceof FormData)
          ? { "Content-Type": "application/json" }
          : undefined,
      });
      const result = await response.json().catch(() => null);

      if (response.status === 401) {
        handleSessionExpired();
        return { ok: false, message: t("Your session has expired") };
      }

      if (!response.ok || !result?.success) {
        return { ok: false, message: t(result?.message || fallbackError) };
      }

      return { ok: true, data: result.data };
    }, (error: unknown) => {
      console.error(fallbackError, error);
      return { ok: false, message: fallbackError };
    });
  };

  const handleCreateGroup = async (
    name: string,
    users: Profile[],
  ): Promise<string | void> => {
    const result = await requestJson(
      "/api/conversations",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "group",
          name,
          memberIds: users.map((user) => user.id),
        }),
      },
      "Could not create the group",
    );

    if (!result.ok) {
      return result.message;
    }

    const conversation = result.data as Conversation;

    setConversations((current) => [
      conversation,
      ...current.filter((item) => item.id !== conversation.id),
    ]);
    setDialogMode(null);

    await handleSelectConversation(conversation.id);
  };

  const applyMembers = (
    conversationId: ConversationId,
    members: GroupMember[],
  ) => {
    setMembersByConversation((current) => ({
      ...current,
      [conversationId]: members,
    }));

    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === conversationId
          ? { ...conversation, memberCount: members.length }
          : conversation,
      ),
    );
  };

  const handleAddMembers = async (
    users: Profile[],
  ): Promise<string | void> => {
    const conversationId = selectedConversationId;

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/members`,
      {
        method: "POST",
        body: JSON.stringify({ userIds: users.map((user) => user.id) }),
      },
      "Could not add people",
    );

    if (!result.ok) {
      return result.message;
    }

    applyMembers(conversationId, result.data as GroupMember[]);
    setDialogMode(null);
  };

  /** Forget a conversation locally (after leaving it). */
  const forgetConversation = (conversationId: ConversationId) => {
    setConversations((current) =>
      current.filter((conversation) => conversation.id !== conversationId),
    );
    setMessagesByConversation((current) => {
      const next = { ...current };
      delete next[conversationId];
      return next;
    });
    setSelectedConversationId((current) =>
      current === conversationId ? "" : current,
    );
    setShowMobileChat(false);
  };

  const handleRemoveMember = async (
    userId: string,
  ): Promise<string | void> => {
    const conversationId = selectedConversationId;

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(userId)}`,
      { method: "DELETE" },
      "Could not update the group",
    );

    if (!result.ok) {
      return result.message;
    }

    const data = result.data as { members: GroupMember[] };
    applyMembers(conversationId, data.members);
  };

  const handleLeaveGroup = async (): Promise<string | void> => {
    const conversationId = selectedConversationId;

    if (!profile) {
      return "Could not leave the group";
    }

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(profile.id)}`,
      { method: "DELETE" },
      "Could not leave the group",
    );

    if (!result.ok) {
      return result.message;
    }

    forgetConversation(conversationId);
  };

  const handleRenameGroup = async (
    name: string,
  ): Promise<string | void> => {
    const conversationId = selectedConversationId;

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}`,
      { method: "PATCH", body: JSON.stringify({ name }) },
      "Could not rename the group",
    );

    if (!result.ok) {
      return result.message;
    }

    const updated = result.data as { name: string; fallback: string };

    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === conversationId
          ? { ...conversation, name: updated.name, fallback: updated.fallback }
          : conversation,
      ),
    );
  };

  /* ==========================================================
   * CHAT THEME (shared by everyone in the chat)
   * ========================================================== */

  const setConversationTheme = (conversationId: ConversationId, theme: ChatTheme | null) => {
    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === conversationId ? { ...conversation, theme } : conversation,
      ),
    );
  };

  /** Resolves to an error message, or null once saved. */
  const handleSaveTheme = async (conversationId: ConversationId, choice: ThemeChoice): Promise<string | null> => {
    let body: BodyInit;

    if (choice.kind === "photo") {
      const form = new FormData();
      form.set("file", choice.file);
      form.set("accent", choice.accent);
      body = form;
    } else {
      body = JSON.stringify({ theme: choice.theme });
    }

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/theme`,
      { method: "PUT", body },
      "Could not change the theme",
    );

    if (!result.ok) {
      return result.message;
    }

    const saved = result.data as { theme: ChatTheme | null; message: Message | null };

    setConversationTheme(conversationId, saved.theme);

    if (saved.message) {
      setMessagesByConversation((current) => ({
        ...current,
        [conversationId]: upsertMessage(current[conversationId] ?? [], saved.message!),
      }));
    }

    return null;
  };

  /** Someone changed a chat's theme: load it (with a fresh photo URL). */
  const refreshThemeRef = useRef((conversationId: ConversationId) => {
    void attempt(async () => {
      const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/theme`);
      const result = await response.json().catch(() => null);

      if (response.ok && result?.success) {
        setConversationTheme(conversationId, (result.data as { theme: ChatTheme | null }).theme);
      }
    }, (error: unknown) => {
      console.error("Failed to load the chat theme:", error);
    });
  });

  /* ==========================================================
 * MARK CONVERSATION AS READ
 * ========================================================== */

// Messages the server was already told about.
const askedToReadRef = useRef(new Set<string>());

const markConversationAsRead = async (
  conversationId: ConversationId,
  messages: Message[],
) => {
  // Each message once. This runs with every change of the messages,
  // also while an answer is on its way, and the server doesn't list
  // messages that were already read on another device.
  const messageIds =
    getUnreadIncomingMessageIds(messages).filter(
      (id) => !askedToReadRef.current.has(id),
    );

  if (messageIds.length === 0) {
    return;
  }

  messageIds.forEach((id) => askedToReadRef.current.add(id));

  // New incoming messages were seen: clear this chat's unread
  // badge (the server moves last_read_at with the same request).
  setUnreadCounts((currentCounts) =>
    currentCounts[conversationId]
      ? { ...currentCounts, [conversationId]: 0 }
      : currentCounts,
  );
  setMentionCounts((current) =>
    current[conversationId] ? { ...current, [conversationId]: 0 } : current,
  );

  return attempt(async () => {
    const response = await fetch(
      `/api/conversations/${conversationId}/messages`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messageIds,
        }),
      },
    );

    if (!response.ok) {
      const errorData =
        await response.json().catch(() => null);

      fail(new Error(
        errorData?.message ||
          "Failed to mark messages as read",
      ));
    }

    setMessagesByConversation((currentMessages) => {
      const current = currentMessages[conversationId] ?? [];
      const read = markMessagesAsRead(current, messageIds);

      return read === current
        ? currentMessages
        : { ...currentMessages, [conversationId]: read };
    });
  }, (error: unknown) => {
    // Ask again with the next change.
    messageIds.forEach((id) => askedToReadRef.current.delete(id));

    console.error(
      "Failed to mark messages as read:",
      error,
    );
  });
};

  /* ==========================================================
 * AUTO MARK READ
 *
 * Mark incoming unread messages as read whenever the
 * currently selected conversation has messages loaded.
 * This also handles the default selected conversation
 * after login.
 * ========================================================== */

useEffect(() => {
  const messages =
    messagesByConversation[
      selectedConversationId
    ];

  // A background tab, or a chat behind the feed, has not "seen" anything yet.
  if (!messages || messages.length === 0 || !isPageVisible || !isChatOnScreen) {
    return;
  }

  void markConversationAsRead(
    selectedConversationId,
    messages,
  );
}, [
  selectedConversationId,
  messagesByConversation,
  isPageVisible,
  isChatOnScreen,
]);

  /* ==========================================================
   * PAGE VISIBILITY + TAB TITLE
   * ========================================================== */

  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsPageVisible(!document.hidden);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  // Muted chats don't count in the badge / tab title.
  const totalUnread = Object.entries(unreadCounts).reduce(
    (sum, [conversationId, count]) =>
      isMuted(conversations.find((item) => item.id === conversationId)?.settings) ? sum : sum + count,
    0,
  );

  // Theme "System" follows the OS light/dark switch.
  useEffect(() => watchSystemTheme(), []);

  useEffect(() => {
    document.title = formatDocumentTitle("Chat Platform", totalUnread);
  }, [totalUnread]);

  useEffect(() => {
    selectConversationRef.current = (conversationId) => {
      void handleSelectConversation(conversationId);
    };
  });

  /* ==========================================================
 * SEND MESSAGE
 *
 * Supports:
 * - Text only
 * - Image only
 * - Text + image
 * - Reply + image
 * ========================================================== */

/** Messages shown before the server saved them, for retry. */
const pendingSendsRef = useRef(
  new Map<
    string,
    {
      conversationId: ConversationId;
      text: string;
      replyTo?: Message["replyTo"];
      file?: File;
      voiceDurationMs?: number;
      previewUrl: string | null;
    }
  >(),
);

const replacePendingMessage = (
  conversationId: ConversationId,
  localId: string,
  update: (message: Message) => Message | null,
) => {
  setMessagesByConversation((currentMessages) => {
    const list = currentMessages[conversationId] ?? [];

    if (!list.some((message) => message.id === localId)) {
      return currentMessages;
    }

    return {
      ...currentMessages,
      [conversationId]: list.flatMap((message) => {
        if (message.id !== localId) return [message];
        const next = update(message);
        return next ? [next] : [];
      }),
    };
  });
};

/**
 * Send a message. It shows up right away ("sending"), then
 * the saved message from the server takes its place. If it
 * fails it stays as "not sent", to retry with a tap.
 */
const handleSendMessage = async (
  text: string,
  replyTo?: Message["replyTo"],
  file?: File,
  voiceDurationMs?: number,
  targetConversationId?: ConversationId,
) => {
  const trimmedText =
    text.trim();

  /* --------------------------------------------------------
   * 1. Prevent empty message.
   * -------------------------------------------------------- */

  if (
    !trimmedText &&
    !file
  ) {
    return;
  }

  const conversationId = targetConversationId ?? selectedConversationId;

  if (!conversationId) {
    return;
  }

  /* --------------------------------------------------------
   * 2. Show it right away.
   * -------------------------------------------------------- */

  const localId = `${LOCAL_MESSAGE_PREFIX}${crypto.randomUUID()}`;
  const createdAt = new Date().toISOString();
  const isImage = file ? isImageType(file.type) : false;
  const previewUrl = file && isImage ? URL.createObjectURL(file) : null;

  pendingSendsRef.current.set(localId, {
    conversationId,
    text,
    replyTo,
    file,
    voiceDurationMs,
    previewUrl,
  });

  const pendingMessage: Message = {
    id: localId,
    sender: "me",
    senderId: currentUserIdRef.current ?? undefined,
    text: trimmedText,
    time: new Date(createdAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
    createdAt,
    status: "sending",
    ...(replyTo ? { replyTo } : {}),
    ...(previewUrl ? { imageUrl: previewUrl } : {}),
    ...(file && !isImage
      ? {
          file: {
            name: file.name,
            size: file.size,
            type: file.type,
            url: null,
            voiceDurationMs: voiceDurationMs ?? null,
          },
        }
      : {}),
  };

  setMessagesByConversation((currentMessages) => ({
    ...currentMessages,
    [conversationId]: [...(currentMessages[conversationId] ?? []), pendingMessage],
  }));

  return attempt(async () => {
    let imagePath = "";
    let uploadedFile:
      | { path: string; name: string; size: number; type: string }
      | null = null;

    /* ======================================================
     * 3. UPLOAD ATTACHMENT
     *    Images → message-images, other files → message-files
     * ====================================================== */

    if (file) {
      const upload = await shrinkPhoto(file);
      const validationError = validateAttachment(upload);

      if (validationError) {
        fail(new ApiRequestError(validationError));
      }

      // Straight to storage: too big a file for our own server (4.5 MB).
      const prepared = await apiRequest<{ path: string; signedUrl: string }>(
        `/api/conversations/${encodeURIComponent(conversationId)}/uploads`,
        { method: "POST", body: JSON.stringify({ name: upload.name, type: upload.type, size: upload.size }) },
        "Could not start the upload",
      );

      if (!prepared.ok) {
        fail(
          prepared.status === 401
            ? new AuthRequiredError("Authentication required")
            : new ApiRequestError(prepared.message),
        );
      }

      const { path, signedUrl } = prepared.data;
      const uploaded = await attempt(
        () => uploadToSignedUrl(signedUrl, upload).then(() => true),
        () => false,
      );

      if (!uploaded) {
        fail(new ApiRequestError(t("Upload failed. Please try again.")));
      }

      if (isImageType(upload.type)) {
        imagePath = path;
      } else {
        uploadedFile = { path, name: upload.name.slice(0, 200), size: upload.size, type: upload.type };
      }
    }

    /* ======================================================
     * 4. CREATE MESSAGE
     * ====================================================== */

    const response =
      await fetch(
        `/api/conversations/${conversationId}/messages`,
        {
          method: "POST",
          headers: {
            "Content-Type":
              "application/json",
          },
          body: JSON.stringify({
            text: trimmedText,
            ...(imagePath ? { imagePath } : {}),
            ...(uploadedFile ? { file: uploadedFile } : {}),
            ...(replyTo ? { replyToId: replyTo.id } : {}),
            ...(uploadedFile && voiceDurationMs ? { voiceDurationMs: Math.round(voiceDurationMs) } : {}),
          }),
        },
      );

    if (response.status === 401) {
      fail(new AuthRequiredError("Authentication required"));
    }

    if (!response.ok) {
      const errorData =
        await response
          .json()
          .catch(() => null);

      fail(new ApiRequestError(
        errorData?.message ||
          "Failed to send message",
      ));
    }

    const result =
      await response.json();

    const apiMessage =
      result.data as Message;

    // The API returns the saved reply preview; fall back to the
    // local one if it is missing.
    const newMessage: Message = {
      ...apiMessage,
      ...(replyTo && !apiMessage.replyTo ? { replyTo } : {}),
    };

    /* ======================================================
     * 5. THE SAVED MESSAGE TAKES THE PLACE OF THE LOCAL ONE
     * ====================================================== */

    pendingSendsRef.current.delete(localId);

    setMessagesByConversation((currentMessages) => ({
      ...currentMessages,
      [conversationId]: replaceLocalMessage(
        currentMessages[conversationId] ?? [],
        localId,
        newMessage,
      ),
    }));

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
  }, (error: unknown) => {
    if (error instanceof AuthRequiredError) {
      handleSessionExpired();
      return;
    }

    if (!(error instanceof ApiRequestError)) {
      console.error(
        "Failed to send message:",
        error,
      );
    }

    replacePendingMessage(conversationId, localId, (message) => ({ ...message, status: "failed" }));

    setToast(
      error instanceof Error ? error.message : "Failed to send message",
    );
  });
};

/** Tap on "not sent": send it again. */
const handleRetryMessage = (localId: string) => {
  const pending = pendingSendsRef.current.get(localId);

  if (!pending) {
    return;
  }

  pendingSendsRef.current.delete(localId);
  replacePendingMessage(pending.conversationId, localId, () => null);

  if (pending.previewUrl) {
    URL.revokeObjectURL(pending.previewUrl);
  }

  void handleSendMessage(
    pending.text,
    pending.replyTo,
    pending.file,
    pending.voiceDurationMs,
    pending.conversationId,
  );
};


    /* ==========================================================
   * EDIT MESSAGE
   *
   * PATCH /api/conversations/:conversationId/messages
   *
   * Only the message owner can edit the message.
   * Backend validates ownership using the authenticated user.
   * ========================================================== */

  const handleEditMessage = async (
    messageId: string,
    text: string,
  ) => {
    const trimmedText = text.trim();

    /**
     * ----------------------------------------------------------
     * 1. Validate edited text
     * ----------------------------------------------------------
     */
    if (!trimmedText) {
      return;
    }

    return attempt(async () => {
      /**
       * --------------------------------------------------------
       * 2. Update message in backend
       * --------------------------------------------------------
       */
      const response = await fetch(
        `/api/conversations/${selectedConversationId}/messages`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messageIds: [messageId],
            content: trimmedText,
          }),
        },
      );

      /**
       * --------------------------------------------------------
       * 3. Handle API error
       * --------------------------------------------------------
       */
      if (!response.ok) {
        const errorData = await response
          .json()
          .catch(() => null);

        fail(new Error(
          errorData?.message ||
            "Failed to edit message",
        ));
      }

      /**
       * --------------------------------------------------------
       * 4. Read updated message
       * --------------------------------------------------------
       */
      const result = await response.json();

      const updatedMessage = result.data?.[0] as
        | {
            id: string;
            content: string;
          }
        | undefined;

      if (!updatedMessage) {
        fail(new Error(
          "Message was not updated",
        ));
      }

      /**
       * --------------------------------------------------------
       * 5. Update local UI
       *
       * Realtime UPDATE will also reach the other user.
       * --------------------------------------------------------
       */
      setMessagesByConversation(
        (currentMessages) => {
          const currentConversationMessages =
            currentMessages[
              selectedConversationId
            ] ?? [];

          return {
            ...currentMessages,

            [selectedConversationId]:
              currentConversationMessages.map(
                (message) =>
                  message.id ===
                  updatedMessage.id
                    ? {
                        ...message,
                        text:
                          updatedMessage.content,
                      }
                    : message,
              ),
          };
        },
      );
    }, (error: unknown) => {
      console.error(
        "Failed to edit message:",
        error,
      );
    });
  };

  /* ==========================================================
   * DELETE MESSAGE (for everyone)
   *
   * DELETE /api/conversations/:conversationId/messages
   * The message stays in place as "message deleted"; other
   * members get the change through realtime.
   * ========================================================== */

  const handleDeleteMessage = async (
    messageId: string,
  ) => {
    const conversationId = selectedConversationId;

    return attempt(async () => {
      const response = await fetch(
        `/api/conversations/${conversationId}/messages`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messageId }),
        },
      );

      const result = await response.json().catch(() => null);

      if (!response.ok || !result?.success) {
        fail(new Error(result?.message || "Failed to delete message"));
      }

      setMessagesByConversation((currentMessages) => ({
        ...currentMessages,
        [conversationId]: upsertMessage(
          currentMessages[conversationId] ?? [],
          result.data as Message,
        ),
      }));
    }, (error: unknown) => {
      console.error("Failed to delete message:", error);
      setToast(
        error instanceof Error ? error.message : "Failed to delete message",
      );
    });
  };

  /* ==========================================================
   * VOICE MESSAGE
   * ========================================================== */

  const handleSendVoice = (
    file: File,
    durationMs: number,
    replyTo?: Message["replyTo"],
  ) => {
    void handleSendMessage("", replyTo, file, durationMs);
  };

  /* ==========================================================
   * PIN / UNPIN
   * ========================================================== */

  /* ==========================================================
   * CHAT ORGANIZATION (mute / archive / pin / folders / stars)
   * ========================================================== */

  const settingsByConversation: Record<string, ChatSettings> = Object.fromEntries(
    conversations.map((conversation) => [conversation.id, conversation.settings ?? EMPTY_SETTINGS]),
  );

  const setConversationSettings = (conversationId: string, settings: ChatSettings) =>
    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === conversationId ? { ...conversation, settings } : conversation,
      ),
    );

  const handleUpdateChatSettings = async (conversationId: string, patch: SettingsPatch) => {
    const previous = settingsByConversation[conversationId] ?? EMPTY_SETTINGS;

    // Show the change right away; undo it if the server refuses.
    const now = new Date().toISOString();
    setConversationSettings(conversationId, {
      ...previous,
      ...(patch.archived !== undefined ? { archivedAt: patch.archived ? now : null } : {}),
      ...(patch.pinned !== undefined ? { pinnedAt: patch.pinned ? now : null } : {}),
      ...(patch.folderId !== undefined ? { folderId: patch.folderId } : {}),
    });

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/settings`,
      { method: "PATCH", body: JSON.stringify(patch) },
      t("Could not update the chat"),
    );

    if (!result.ok) {
      setConversationSettings(conversationId, previous);
      setToast(result.message);
      return;
    }

    setConversationSettings(conversationId, result.data as ChatSettings);

    if (patch.archived) {
      setToast(t("Chat archived"));
    }
  };

  const folderRequest = async (url: string, init: RequestInit, fallback: string) => {
    const result = await requestJson(url, init, fallback);

    if (!result.ok) {
      return result.message;
    }

    const list = await requestJson("/api/folders", { method: "GET" }, fallback);

    if (list.ok) {
      setFolders(list.data as ChatFolder[]);
    }

    return null;
  };

  const handleStarMessage = async (messageId: string, starred: boolean) => {
    setStarredIds((current) => {
      const next = new Set(current);
      if (starred) next.add(messageId);
      else next.delete(messageId);
      return next;
    });

    const result = await requestJson(
      "/api/stars",
      { method: "POST", body: JSON.stringify({ messageId, starred }) },
      t("Could not update the star"),
    );

    if (!result.ok) {
      setStarredIds((current) => {
        const next = new Set(current);
        if (starred) next.delete(messageId);
        else next.add(messageId);
        return next;
      });
      setToast(result.message);
      return;
    }

    if (starred) {
      setToast(t("Added to starred messages"));
    }
  };

  const handleStoryPref = async (userId: string, pref: "mute" | "hide", value: boolean) => {
    const key = pref === "mute" ? "muted" : "hidden";
    const apply = (on: boolean) =>
      setStoryPrefs((current) => {
        const next = new Set(current[key]);
        if (on) next.add(userId);
        else next.delete(userId);
        return { ...current, [key]: next };
      });

    apply(value);

    const result = await requestJson(
      "/api/stories/prefs",
      { method: "POST", body: JSON.stringify({ userId, pref, value }) },
      t("Could not save"),
    );

    if (!result.ok) {
      apply(!value);
      setToast(result.message);
      return;
    }

    void reloadStories();
  };

  /** Open a chat and scroll to one of its messages. */
  const openMessage = (conversationId: string, messageId: string) => {
    if (conversationId !== selectedConversationId) {
      selectConversationRef.current(conversationId);
    }

    setFocusRequest({ conversationId, messageId });
  };

  const handlePinMessage = async (messageId: string, pinned: boolean) => {
    const conversationId = selectedConversationId;

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/pins`,
      { method: "POST", body: JSON.stringify({ messageId, pinned }) },
      pinned ? "Could not pin the message" : "Could not unpin the message",
    );

    if (!result.ok) {
      setToast(result.message);
      return;
    }

    const { pinnedAt } = result.data as { pinnedAt: string | null };

    const loaded = (messagesByConversation[conversationId] ?? []).find(
      (message) => message.id === messageId,
    );

    setMessagesByConversation((current) => ({
      ...current,
      [conversationId]: (current[conversationId] ?? []).map((message) =>
        message.id === messageId ? { ...message, pinnedAt } : message,
      ),
    }));

    setPinnedByConversation((current) => {
      const others = (current[conversationId] ?? []).filter(
        (message) => message.id !== messageId,
      );
      const original =
        loaded ?? current[conversationId]?.find((message) => message.id === messageId);

      return {
        ...current,
        [conversationId]:
          pinnedAt && original ? [{ ...original, pinnedAt }, ...others] : others,
      };
    });
  };

  /* ==========================================================
   * STICKERS, GIFS, POLLS
   * ========================================================== */

  /** Put a message returned by the API into its conversation. */
  const showSentMessage = (conversationId: string, message: Message) => {
    setMessagesByConversation((current) => ({
      ...current,
      [conversationId]: upsertMessage(current[conversationId] ?? [], message),
    }));
  };

  const sendRichMessage = async (body: { sticker: string } | { gifUrl: string }) => {
    const conversationId = selectedConversationId;

    if (!conversationId) {
      return;
    }

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
      { method: "POST", body: JSON.stringify(body) },
      "sticker" in body ? "Could not send the sticker" : "Could not send the GIF",
    );

    if (!result.ok) {
      setToast(result.message);
      return;
    }

    showSentMessage(conversationId, result.data as Message);
  };

  /** Send one of my own GIFs: copied into the chat, then sent as a photo. */
  const sendMyGif = async (gifId: string, conversationId = selectedConversationId): Promise<string | null> => {
    if (!conversationId) {
      return t("Could not send the GIF");
    }

    const chat = `/api/conversations/${encodeURIComponent(conversationId)}`;
    const copied = await requestJson(
      `${chat}/gif`,
      { method: "POST", body: JSON.stringify({ gifId }) },
      "Could not send the GIF",
    );

    if (!copied.ok) {
      return copied.message;
    }

    const sent = await requestJson(
      `${chat}/messages`,
      { method: "POST", body: JSON.stringify({ imagePath: (copied.data as { path: string }).path }) },
      "Could not send the GIF",
    );

    if (!sent.ok) {
      return sent.message;
    }

    showSentMessage(conversationId, sent.data as Message);
    return null;
  };

  /** Keep a GIF made in the GIF maker, and send it to the open chat when asked. */
  const saveCreatedGif = async (gif: Blob, send: boolean): Promise<string | null> => {
    const conversationId = selectedConversationId;
    const form = new FormData();
    form.append("file", new File([gif], "gif.gif", { type: "image/gif" }));

    const saved = await requestJson("/api/gifs/mine", { method: "POST", body: form }, "Could not save the GIF");

    if (!saved.ok) {
      return saved.message;
    }

    if (!send) {
      setToast(t("Saved to My GIFs"));
      return null;
    }

    const failure = await sendMyGif((saved.data as { gif: { id: string } }).gif.id, conversationId);

    if (failure) {
      // It is kept: it can be sent again from My GIFs.
      setToast(failure);
    }

    return null;
  };

  /** Add a GIF someone sent to my own GIFs. */
  const saveGifFromMessage = async (message: Message) => {
    const result = await requestJson(
      "/api/gifs/mine",
      { method: "POST", body: JSON.stringify({ messageId: message.id }) },
      "Could not save the GIF",
    );

    setToast(result.ok ? t("Saved to My GIFs") : result.message);
  };

  /** Send a point on the map. Resolves to an error message or null. */
  const sendLocation = async (location: MessageLocation): Promise<string | null> => {
    const conversationId = selectedConversationId;

    if (!conversationId) {
      return t("Could not send the location");
    }

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
      { method: "POST", body: JSON.stringify({ location }) },
      "Could not send the location",
    );

    if (!result.ok) {
      return result.message;
    }

    showSentMessage(conversationId, result.data as Message);
    return null;
  };

  const handleCreatePoll = async (input: PollInput): Promise<string | null> => {
    const conversationId = selectedConversationId;

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/polls`,
      { method: "POST", body: JSON.stringify(input) },
      "Could not create the poll",
    );

    if (!result.ok) {
      return result.message;
    }

    showSentMessage(conversationId, result.data as Message);
    return null;
  };

  const updatePoll = async (
    messageId: string,
    pollId: string,
    body: { optionIds: string[] } | { close: true },
  ) => {
    const conversationId = selectedConversationId;

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/polls/${encodeURIComponent(pollId)}`,
      { method: "POST", body: JSON.stringify(body) },
      "close" in body ? "Could not close the poll" : "Could not save your vote",
    );

    if (!result.ok) {
      setToast(result.message);
      return;
    }

    const updated = result.data as Message | null;

    if (updated?.id === messageId) {
      showSentMessage(conversationId, updated);
    }
  };

  /* ==========================================================
   * FORWARD
   * ========================================================== */

  const handleForward = async (
    targetConversationId: string,
  ): Promise<string | void> => {
    if (!forwardingMessage) {
      return;
    }

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(targetConversationId)}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ forwardFromId: forwardingMessage.id }),
      },
      "Could not forward the message",
    );

    if (!result.ok) {
      return result.message;
    }

    // Show it right away if that chat is loaded (realtime would too).
    setMessagesByConversation((current) =>
      current[targetConversationId]
        ? {
            ...current,
            [targetConversationId]: upsertMessage(
              current[targetConversationId],
              result.data as Message,
            ),
          }
        : current,
    );
  };

  /* ==========================================================
   * CURRENT MESSAGES
   * ========================================================== */

  const currentMessages =
    messagesByConversation[
      selectedConversationId
    ] ?? [];

  /* ==========================================================
   * LAST MESSAGE PREVIEW / TIME / ACTIVITY
   *
   * From the newest loaded message, or — when that is older, or
   * nothing is loaded yet — from the server's lastMessage.
   * ========================================================== */

  const lastMessagePreviewByConversation: Record<ConversationId, string> = {};
  const lastMessageTimeByConversation: Record<ConversationId, string> = {};
  const lastActivityByConversation: Record<ConversationId, number> = {};

  for (const conversation of conversations) {
    const loaded = messagesByConversation[conversation.id];
    // Theme lines don't count as activity (the chat keeps its place).
    const newest = loaded?.filter((message) => !message.event).at(-1);
    // After a pause the list can know a newer one than was loaded before.
    const last =
      newest && Date.parse(conversation.lastMessage?.createdAt ?? "") > Date.parse(newest.createdAt ?? "")
        ? undefined
        : newest;

    let preview = "";
    let isMine = false;
    let createdAt: string | undefined;
    let time = "";

    if (last) {
      preview = describeMessageForPreview(last);
      isMine = last.sender === "me";
      createdAt = last.createdAt;
      time = last.time;
    } else if (conversation.lastMessage) {
      preview = isSharedPostText(conversation.lastMessage.text)
        ? `↗ ${t("Shared a post")}`
        : conversation.lastMessage.text;
      isMine = conversation.lastMessage.isMine;
      createdAt = conversation.lastMessage.createdAt;
      time = new Date(createdAt).toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
      });
    }

    lastMessagePreviewByConversation[conversation.id] =
      preview && isMine ? `${t("You")}: ${preview}` : preview;
    lastMessageTimeByConversation[conversation.id] = time;

    const timestamp = createdAt ? Date.parse(createdAt) : Number.NaN;

    if (!Number.isNaN(timestamp)) {
      lastActivityByConversation[conversation.id] = timestamp;
    }
  }

  /* ==========================================================
   * ACTIVE CONVERSATION NAME
   * ========================================================== */

  const conversationNames: Record<
    ConversationId,
    string
  > = Object.fromEntries(
    conversations.map(
      (conversation) => [
        conversation.id,
        conversation.name,
      ],
    ),
  );

  const activeConversationName =
    conversationNames[
      selectedConversationId
    ] ?? t("Conversation");

  const activeConversationFallback =
    conversations.find(
      (conversation) =>
        conversation.id === selectedConversationId,
    )?.fallback;

  /* ==========================================================
   * PRESENCE FOR THE UI
   * ========================================================== */

  const onlineSet = new Set(onlineUserIds);

  const getLastSeenAt = (user: Profile): number | undefined => {
    const fromProfile = user.lastSeenAt
      ? Date.parse(user.lastSeenAt)
      : undefined;
    const observed = lastSeenByUser[user.id];

    if (fromProfile === undefined) {
      return observed;
    }

    return observed === undefined
      ? fromProfile
      : Math.max(fromProfile, observed);
  };

  const getUserStatus = (user: Profile): UserStatus =>
    onlineSet.has(user.id)
      ? { online: true, text: "Online" }
      : { online: false, text: formatLastSeen(getLastSeenAt(user)) };

  const activeConversation =
    conversations.find(
      (conversation) => conversation.id === selectedConversationId,
    ) ?? null;

  const activeMembers = membersByConversation[selectedConversationId];
  const isActiveGroup = activeConversation?.kind === "group";
  const activeOtherUser = isActiveGroup
    ? null
    : (activeConversation?.otherUser ?? null);
  const isActiveCompanion = isCompanion(activeOtherUser?.id);

  // Translation uses the same Claude as the AI chat, which needs
  // no translating: it answers in my language.
  const autoTranslateOffered = companionReady === true && Boolean(activeConversation) && !isActiveCompanion;
  const autoTranslate = useAutoTranslateSetting(selectedConversationId, autoTranslateOffered);

  const activePresence: UserPresence | undefined = activeOtherUser
    ? { status: onlineSet.has(activeOtherUser.id) ? "online" : "offline" }
    : undefined;

  const activeLastSeenText = activeOtherUser
    ? formatLastSeen(getLastSeenAt(activeOtherUser))
    : undefined;

  const currentUserPresence: UserPresence = {
    status: profile && onlineSet.has(profile.id) ? "online" : "offline",
  };

  const groupOnlineCount =
    activeMembers?.filter(
      (member) =>
        member.user.id !== profile?.id && onlineSet.has(member.user.id),
    ).length ?? 0;

  const activeStatusText = isActiveGroup
    ? `${tn(activeMembers?.length ?? activeConversation?.memberCount ?? 0, "{n} member", "{n} members")}${
        groupOnlineCount > 0 ? ` · ${t("{n} online", { n: groupOnlineCount })}` : ""
      }`
    : isActiveCompanion
      ? t("AI · not a person")
      : [
          activePresence?.status === "online" ? t("Online") : activeLastSeenText,
          formatStatus(activeOtherUser?.status),
        ]
          .filter(Boolean)
          .join(" · ");

  const senderProfiles = Object.fromEntries(
    (activeMembers ?? []).map((member) => [
      member.user.id,
      {
        displayName: member.user.displayName,
        avatarUrl: member.user.avatarUrl,
      },
    ]),
  );

  const incomingRequestCount = friendsOverview?.incoming.length ?? 0;

  const unreadConversationItems = conversations
    .filter((conversation) => (unreadCounts[conversation.id] ?? 0) > 0)
    .map((conversation) => ({
      id: conversation.id,
      name: conversation.name,
      avatarUrl: conversation.otherUser?.avatarUrl ?? null,
      unreadCount: unreadCounts[conversation.id] ?? 0,
      preview: conversation.lastMessage?.text,
    }));

  const handleStartCall = (video: boolean) => {
    if (!activeConversation || !activeOtherUser) {
      return;
    }

    void startCall(activeConversation.id, activeOtherUser.id, video).then(
      (errorMessage) => {
        if (errorMessage) {
          setToast(errorMessage);
        }
      },
    );
  };

  // The person on the other end of the current/ringing call.
  const callPeer =
    call.phase === "idle"
      ? null
      : (conversations.find(
          (conversation) => conversation.id === call.conversationId,
        )?.otherUser ?? null);

  /* ---------- photos, files, mentions, "Seen by" ---------- */

  const senderNameOf = (message: Message): string =>
    message.sender === "me"
      ? "You"
      : (activeMembers?.find((member) => member.user.id === message.senderId)
          ?.user.displayName ??
        activeOtherUser?.displayName ??
        activeConversation?.name ??
        "");

  const activeImages: ViewerImage[] = currentMessages
    .filter((message) => message.imageUrl && !message.deleted)
    .map((message) => ({
      id: message.id,
      url: message.imageUrl as string,
      caption: `${senderNameOf(message)} · ${message.time}`,
    }));

  const activeMedia: ConversationMedia = {
    photos: [...activeImages].reverse().map(({ id, url }) => ({ id, url })),
    files: currentMessages
      .filter((message) => message.file && !message.deleted)
      .reverse()
      .map((message) => ({ ...message.file!, id: message.id })),
  };

  const mentionCandidates = isActiveGroup
    ? (activeMembers ?? []).map((member) => ({
        id: member.user.id,
        username: member.user.username,
        displayName: member.user.displayName,
        avatarUrl: member.user.avatarUrl,
      }))
    : [];

  // Groups: who has read up to my latest message.
  const mySeenTarget = isActiveGroup
    ? [...currentMessages]
        .reverse()
        .find((message) => message.sender === "me" && !message.deleted && message.createdAt)
    : undefined;

  const otherMembers = (activeMembers ?? []).filter(
    (member) => member.user.id !== profile?.id,
  );

  const seenBy =
    mySeenTarget?.createdAt && activeMembers
      ? {
          messageId: mySeenTarget.id,
          names: otherMembers
            .filter(
              (member) =>
                member.lastReadAt &&
                Date.parse(member.lastReadAt) >= Date.parse(mySeenTarget.createdAt!),
            )
            .map((member) => member.user.displayName),
          total: otherMembers.length,
        }
      : null;

  const activeHistory = historyByConversation[selectedConversationId];

  /* ==========================================================
   * MOBILE TAB BAR + SHARING POSTS
   * ========================================================== */

  const mobileTab: MobileTab | null =
    activeView === "messages"
      ? "chats"
      : feedRoute.kind === "home"
        ? "feed"
        : feedRoute.kind === "reels"
          ? "reels"
          : feedRoute.kind === "explore"
            ? "search"
            : null;

  const handleMobileTab = (tab: MobileTab) => {
    if (tab === "chats") setActiveView("messages");
    else if (tab === "notifications") openNotifications();
    else openFeedRoute({ kind: tab === "feed" ? "home" : tab === "reels" ? "reels" : "explore" });
  };

  /** Pull to refresh, and after a pause: reload chats, friends, activity. */
  const refreshEverything = async () => {
    refreshFriends();
    reloadActivityRef.current();

    return attempt(async () => {
      const { list, companionReady: ready } = await fetchChats();
      setConversations(list);
      setCompanionReady(ready);
      setLoadFailed(false);

      // The chat I'm looking at has no unread messages.
      const openId = isChatOnScreenRef.current ? selectedConversationIdRef.current : "";
      setUnreadCounts(toUnreadCounts(list, openId));
      setMentionCounts(toMentionCounts(list, openId));
    }, (error: unknown) => {
      console.error("Failed to reload conversations:", error);
    });
  };

  /* ----------------------------------------------------------
   * PREFETCH: shortly after start, load the newest chats'
   * messages in the background, so opening them is instant.
   * ---------------------------------------------------------- */

  const prefetchRecentChats = useEffectEvent(async () => {
    const ids = conversations
      .slice(0, PREFETCH_CHATS)
      .map((conversation) => conversation.id)
      .filter((id) => !historyRef.current[id]);

    for (const id of ids) {
      if (document.hidden || !navigator.onLine) return;
      await loadMessages(id);
    }
  });

  const hasConversations = !isLoadingConversations && conversations.length > 0;

  useEffect(() => {
    if (!hasConversations) {
      return;
    }

    const timer = window.setTimeout(() => void prefetchRecentChats(), PREFETCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [hasConversations]);

  /* ----------------------------------------------------------
   * CATCH UP after a pause (locked phone, lost connection):
   * Realtime only tells what happens while it is connected, so
   * load the list and the open chat again.
   * ---------------------------------------------------------- */

  /** Pauses so far: the open chat loads its reactions again too. */
  const [pauses, setPauses] = useState(0);

  const catchUp = () => {
    setPauses((count) => count + 1);
    void refreshEverything();

    // (Other chats load when they are opened.)
    if (historyByConversation[selectedConversationId]) {
      void loadMessages(selectedConversationId, { keepOlder: true });
    }
  };

  useEffect(() => {
    catchUpRef.current = catchUp;
  });

  useEffect(() => {
    const endPause = () => catchUpRef.current();
    let hiddenAt = Infinity;

    const handleVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
      } else if (Date.now() - hiddenAt > LONG_PAUSE_MS) {
        endPause();
      }
    };

    window.addEventListener("online", endPause);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.removeEventListener("online", endPause);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const sharePostTo = async (targetConversationId: string): Promise<string | void> => {
    if (!sharingPost) return;

    const result = await requestJson(
      `/api/conversations/${encodeURIComponent(targetConversationId)}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ text: postLink(window.location.origin, sharingPost.id) }),
      },
      "Could not share the post",
    );

    if (!result.ok) {
      return result.message;
    }

    setMessagesByConversation((current) =>
      current[targetConversationId]
        ? {
            ...current,
            [targetConversationId]: upsertMessage(current[targetConversationId], result.data as Message),
          }
        : current,
    );
  };

  const copyPostLink = async (post: ApiPost) => {
    return attempt(async () => {
      await navigator.clipboard.writeText(postLink(window.location.origin, post.id));
      setToast("Link copied");
    }, () => {
      setToast("Could not copy the link");
    });
  };

  const shareElsewhere = async (post: ApiPost) => {
    return attempt(async () => {
      await navigator.share({
        title: t("{name}'s post", { name: post.author.displayName }),
        text: post.caption ?? undefined,
        url: postLink(window.location.origin, post.id),
      });
    }, () => {
      // Cancelled by the user: nothing to do.
    });
  };

  const chatAreaGroupProps = {
    pauses,
    isLoadingMessages: Boolean(selectedConversationId) && !activeHistory,
    hasOlderMessages: Boolean(activeHistory?.hasMore),
    onOpenPost: (postId: string) => openFeedRoute({ kind: "post", id: postId }),
    isLoadingOlder: Boolean(activeHistory?.loading),
    onLoadOlder: () => {
      void loadOlderMessages(selectedConversationId);
    },
    serverPinnedMessages: pinnedByConversation[selectedConversationId],
    onJumpToMessage: (messageId: string) =>
      loadUntilMessage(selectedConversationId, messageId),
    currentUserId: profile?.id,
    currentUsername: profile?.username,
    mentionCandidates,
    // The AI only reads text and stickers.
    onSendVoice: isActiveCompanion ? undefined : handleSendVoice,
    canAttach: !isActiveCompanion,
    onPinMessage: (messageId: string, pinned: boolean) => {
      void handlePinMessage(messageId, pinned);
    },
    onForwardMessage: setForwardingMessage,
    focusMessageId:
      focusRequest?.conversationId === selectedConversationId ? focusRequest.messageId : null,
    onFocusHandled: () => setFocusRequest(null),
    starredMessageIds: starredIds,
    onStarMessage: (messageId: string, starred: boolean) => {
      void handleStarMessage(messageId, starred);
    },
    // Translation uses the same Claude as the AI chat.
    canTranslate: companionReady === true,
    autoTranslate: autoTranslate.setting,
    // The AI answers right away: nothing to schedule.
    canSchedule: !isActiveCompanion,
    onReportMessage: (message: Message) =>
      setReportTarget({
        messageId: message.id,
        userId: message.senderId,
        label: message.text || message.summary || message.sticker || t("Message"),
      }),
    onOpenImage: setViewerImageId,
    onSendSticker: (sticker: string) => {
      void sendRichMessage({ sticker });
    },
    onSendGif: isActiveCompanion
      ? undefined
      : (gifUrl: string) => {
          void sendRichMessage({ gifUrl });
        },
    onSendMyGif: isActiveCompanion
      ? undefined
      : (gifId: string) => {
          void sendMyGif(gifId).then((failure) => {
            if (failure) setToast(failure);
          });
        },
    onSaveGif: isActiveCompanion ? undefined : saveCreatedGif,
    onSaveGifFromMessage: (message: Message) => {
      void saveGifFromMessage(message);
    },
    onCreatePoll: handleCreatePoll,
    onSendLocation: isActiveCompanion ? undefined : sendLocation,
    onVotePoll: (messageId: string, pollId: string, optionIds: string[]) =>
      updatePoll(messageId, pollId, { optionIds }),
    onClosePoll: (messageId: string, pollId: string) =>
      updatePoll(messageId, pollId, { close: true }),
    onStartGroupCall: isActiveGroup
      ? (video: boolean) => {
          void startGroupCall(selectedConversationId, video).then(reportCallError);
        }
      : undefined,
    onJoinGroupCall: (callId: string, video: boolean) => {
      void joinGroupCall(callId, selectedConversationId, video).then(reportCallError);
    },
    activeGroupCallId:
      groupCall.phase === "joining" || groupCall.phase === "active" ? groupCall.callId : null,
    isGroupOwner: Boolean(
      activeMembers?.some((member) => member.user.id === profile?.id && member.role === "owner"),
    ),
    seenBy,
    onError: setToast,
    onStartCall:
      activeOtherUser && !isActiveCompanion && getRelationship(friendsOverview, activeOtherUser.id).kind !== "blocked"
        ? handleStartCall
        : undefined,
    conversationAvatarUrl: activeOtherUser?.avatarUrl ?? null,
    statusText: activeStatusText,
    isGroup: isActiveGroup,
    senderProfiles,
    onOpenInfo: activeConversation ? () => setInfoOpenFor(selectedConversationId) : undefined,
    theme: activeConversation?.theme ?? null,
  };

  // Another chat, the list or the feed: the info closes by itself.
  const isInfoOpen =
    infoOpenFor !== null && infoOpenFor === selectedConversationId && activeView === "messages";

  // Where a message or post can be sent on to: not to the AI.
  const forwardTargets = conversations
    .filter((conversation) => !isCompanion(conversation.otherUser?.id))
    .map((conversation) => ({
      id: conversation.id,
      name: conversation.name,
      avatarUrl: conversation.otherUser?.avatarUrl ?? null,
      kind: conversation.kind,
    }));

  // Desktop sidebar; phones show the same in the menu drawer.
  const sidebar = (
    <Sidebar
      onSetStatus={() => setIsStatusOpen(true)}
      profile={profile}
      isOnline={currentUserPresence.status === "online"}
      onOpenSettings={() => setIsSettingsOpen(true)}
      onNewGroup={() => setDialogMode("group")}
      onOpenFriends={() => setFriendsTab(incomingRequestCount ? "requests" : "friends")}
      onOpenNotifications={openNotifications}
      friendRequestCount={incomingRequestCount}
      notificationCount={totalUnread + incomingRequestCount + activityUnread}
      isAdmin={Boolean(profile?.isAdmin)}
      activeView={activeView}
      onOpenMessages={() => setActiveView("messages")}
      onOpenFeed={() => setActiveView("feed")}
    />
  );

  /** The chat's info: next to the chat (desktop) or full screen (⋮). */
  const renderConversationInfo = (onClose?: () => void) => (
    <RightPanel
            // Reset rename/confirm state per conversation.
            key={selectedConversationId}
            conversation={activeConversation}
            presence={activePresence}
            currentUserPresence={currentUserPresence}
            lastSeenText={activeLastSeenText}
            currentUser={profile}
            members={activeMembers}
            getUserStatus={getUserStatus}
            onAddMembers={() => setDialogMode("add-members")}
            onRemoveMember={handleRemoveMember}
            onLeaveGroup={handleLeaveGroup}
            onRenameGroup={handleRenameGroup}
            onOpenTheme={
              activeConversation && !isActiveCompanion
                ? () => setThemeSheetFor(selectedConversationId)
                : undefined
            }
            onOpenInviteLink={() => setInviteDialogFor(selectedConversationId)}
            autoTranslate={
              autoTranslateOffered
                ? { setting: autoTranslate.setting, onChange: autoTranslate.save }
                : undefined
            }
            relationship={
              activeOtherUser
                ? getRelationship(friendsOverview, activeOtherUser.id)
                : undefined
            }
            onFriendAction={handleFriendAction}
            onReportUser={
              activeOtherUser
                ? () =>
                    setReportTarget({
                      userId: activeOtherUser.id,
                      label: `${activeOtherUser.displayName} (@${activeOtherUser.username})`,
                    })
                : undefined
            }
            storyPrefs={
              activeOtherUser
                ? {
                    muted: storyPrefs.muted.has(activeOtherUser.id),
                    hidden: storyPrefs.hidden.has(activeOtherUser.id),
                  }
                : undefined
            }
            onStoryPref={
              activeOtherUser
                ? (pref, value) => void handleStoryPref(activeOtherUser.id, pref, value)
                : undefined
            }
            media={activeConversation ? activeMedia : undefined}
            onOpenImage={setViewerImageId}
            onClose={onClose}
          />
  );

  /* ==========================================================
   * RENDER
   * ========================================================== */

  return (
    <AppShell
      sidebar={sidebar}
      rightPanel={
        activeView === "feed" || !isDesktop ? undefined : renderConversationInfo()
      }
    >
      {activeView === "feed" && (
        <FeedView
          key={feedTarget.key}
          initialRoute={feedTarget.route}
          onMessage={(user) => void handleStartConversation(user)}
          onShare={setSharingPost}
          onRouteChange={setFeedRoute}
          suggestFriends={friendsOverview !== null && friendsOverview.friends.length < SUGGEST_FRIENDS_BELOW}
          onFriendsChanged={refreshFriends}
          me={profile}
          onBack={() => setActiveView("messages")}
          onToast={setToast}
          onReport={(post) =>
            setReportTarget({
              postId: post.id,
              label: post.caption
                ? `${post.author.displayName}: ${post.caption.slice(0, 120)}`
                : t("{name}'s post", { name: post.author.displayName }),
            })
          }
        />
      )}

      {/* ======================================================
       * DESKTOP / TABLET CONTENT
       * ====================================================== */}

      <div className={activeView === "feed" ? "hidden" : "flex min-h-0 min-w-0 flex-1"}>
        {/* ====================================================
         * CONVERSATION LIST
         * ==================================================== */}

        <div
          className={
            showMobileChat
              ? "hidden md:flex"
              : // Full width on phones; the list sets its own width (w-80) from md up.
                "flex w-full md:w-auto"
          }
        >
          <ConversationList
            onRefresh={refreshEverything}
            onOpenMenu={() => setIsMobileMenuOpen(true)}
            onFindFriends={() => setFriendsTab("add")}
            companion={companion}
            header={
              <StoriesBar
                feed={storyFeed}
                me={profile}
                onCreate={() => setIsCreateStoryOpen(true)}
                onOpen={openStories}
                lives={liveFeed}
                onGoLive={() => setIsGoingLive(true)}
                onWatchLive={setWatchingLiveId}
              />
            }
            onNewConversation={() =>
              setDialogMode("direct")
            }
            lastActivityByConversation={
              lastActivityByConversation
            }
            conversations={conversations.map(
              (conversation) => ({
                ...conversation,
                // The DB "online" column is static: use real
                // presence of the other person (direct chats).
                online: Boolean(
                  conversation.kind === "direct" &&
                    conversation.otherUser &&
                    onlineSet.has(conversation.otherUser.id),
                ),
              }),
            )}
            isLoading={
              isLoadingConversations
            }
            onRetry={loadFailed && conversations.length === 0 ? retryLoading : undefined}
            selectedConversationId={
              selectedConversationId
            }
            isChatOnScreen={isChatOnScreen}
            onSelectConversation={
              handleSelectConversation
            }
            unreadCounts={
              unreadCounts
            }
            mentionCounts={mentionCounts}
            settingsByConversation={settingsByConversation}
            folders={folders}
            onUpdateSettings={(conversationId, patch) => {
              void handleUpdateChatSettings(conversationId, patch);
            }}
            onManageFolders={() => setIsFoldersOpen(true)}
            onOpenSearch={() => setMessageListMode("search")}
            onOpenStarred={() => setMessageListMode("starred")}
            onOpenFeed={() => setActiveView("feed")}
            lastMessagePreviewByConversation={
              lastMessagePreviewByConversation
            }
            lastMessageTimeByConversation={
              lastMessageTimeByConversation
            }
          />
        </div>

        {/* ====================================================
         * DESKTOP CHAT
         * ==================================================== */}

        {isDesktop && (
          <div className="hidden min-w-0 flex-1 flex-col md:flex">
            <div className="min-h-0 flex-1">
              {!selectedConversationId ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-(--surface-hover) text-(--primary)">
                    <MessagesSquare aria-hidden="true" size={30} />
                  </div>
                  <h2 className="text-base font-semibold text-(--text-primary)">
                    {isLoadingConversations ? t("Loading...") : t("No conversation selected")}
                  </h2>
                  {!isLoadingConversations && (
                    <>
                      <p className="max-w-sm text-sm text-(--text-secondary)">
                        {t("Choose a conversation, or find someone to message.")}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setDialogMode("direct")
                        }
                        className="mt-1 rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white transition hover:brightness-110"
                      >
                        {t("New message")}
                      </button>
                    </>
                  )}
                </div>
              ) : (
              <ChatArea
                // Remount per conversation so reply/edit state, the
                // composer draft and image preview never leak into
                // another conversation.
                key={selectedConversationId}
                conversationId={
                  selectedConversationId
                }
                conversationName={
                  activeConversationName
                }
                conversationFallback={
                  activeConversationFallback
                }
                messages={
                  currentMessages
                }
                presence={activePresence}
                {...chatAreaGroupProps}
                isTyping={isTyping}
                onSendMessage={
                  handleSendMessage
                }
                onRetryMessage={handleRetryMessage}
                onEditMessage={
                  handleEditMessage
                }
                onDeleteMessage={
                  handleDeleteMessage
                }
                onTypingChange={
                  handleTypingChange
                }
              />
              )}
            </div>
          </div>
        )}
      </div>

      {!online && (
        <div
          role="status"
          className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.5rem)] z-[130] flex justify-center"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-3 py-1 text-xs font-semibold text-black shadow-lg">
            <WifiOff aria-hidden="true" size={14} /> {t("You're offline. Showing what was saved.")}
          </span>
        </div>
      )}

      {/* Phones: settings, logout, friends, status, groups. */}
      <MobileMenu open={isMobileMenuOpen} onClose={() => setIsMobileMenuOpen(false)}>
        {sidebar}
      </MobileMenu>

      {/* Phones: Chats / Feed / Reels / Search / Notifications. */}
      <MobileTabBar
        active={mobileTab}
        chatBadge={totalUnread}
        notificationBadge={incomingRequestCount + activityUnread}
        onSelect={handleMobileTab}
      />

      {/* ======================================================
       * MOBILE CHAT SCREEN
       * ====================================================== */}

      {!isDesktop && isChatOnScreen && (
        <div
          className="
            fixed
            inset-0
            z-50
            flex
            min-h-0
            flex-col
            bg-[var(--background)]
            pt-[env(safe-area-inset-top)]
            pr-[env(safe-area-inset-right)]
            pb-[env(safe-area-inset-bottom)]
            pl-[env(safe-area-inset-left)]
            md:hidden
          "
        >
          <div className="min-h-0 flex-1">
            <ChatArea
              // Remount per conversation so reply/edit state, the
              // composer draft and image preview never leak into
              // another conversation.
              key={selectedConversationId}
              conversationId={
                selectedConversationId
              }
              conversationName={
                activeConversationName
              }
              conversationFallback={
                activeConversationFallback
              }
              messages={
                currentMessages
              }
              presence={activePresence}
              {...chatAreaGroupProps}
              isTyping={isTyping}
              onBack={
                handleMobileBack
              }
              onSendMessage={
                handleSendMessage
              }
              onRetryMessage={handleRetryMessage}
              onEditMessage={
                handleEditMessage
              }
              onDeleteMessage={
                handleDeleteMessage
              }
              onTypingChange={
                handleTypingChange
              }
            />
          </div>
        </div>
      )}
      {/* ======================================================
       * CHAT INFO (⋮) on phones and tablets
       * ====================================================== */}

      {isInfoOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("Conversation Info")}
          className="fixed inset-0 z-50 flex min-h-0 flex-col bg-[var(--background)] pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] lg:hidden"
        >
          {renderConversationInfo(() => setInfoOpenFor(null))}
        </div>
      )}

      {dialogMode !== null && (
        <NewConversationDialog
          // Remount when switching between modes.
          key={dialogMode}
          open
          initialMode={dialogMode}
          onClose={() => setDialogMode(null)}
          onSelectUser={handleStartConversation}
          onCreateGroup={handleCreateGroup}
          onAddMembers={handleAddMembers}
          excludeUserIds={
            dialogMode === "add-members"
              ? (activeMembers ?? []).map((member) => member.user.id)
              : profile
                ? [profile.id]
                : []
          }
          companion={companion}
        />
      )}

      {isCompanionIntroOpen && (
        <CompanionIntroDialog
          ready={companionReady === true}
          onClose={() => setIsCompanionIntroOpen(false)}
          onStart={startCompanion}
        />
      )}

      {toast && (
        <div
          role="alert"
          className="fixed bottom-6 left-1/2 z-110 max-w-sm -translate-x-1/2 rounded-xl border border-(--border) bg-(--surface) px-4 py-3 text-sm text-(--text-primary) shadow-2xl"
        >
          {t(toast)}
        </div>
      )}

      {inviteDialogFor !== null && inviteDialogFor === selectedConversationId && activeConversation && (
        <InviteLinkDialog
          key={inviteDialogFor}
          conversationId={inviteDialogFor}
          groupName={activeConversation.name}
          onClose={() => setInviteDialogFor(null)}
        />
      )}

      {joinCode !== null && (
        <JoinGroupDialog
          code={joinCode}
          onClose={() => setJoinCode(null)}
          onOpenChat={(conversationId) => {
            setJoinCode(null);
            void refreshEverything().then(() => handleSelectConversation(conversationId));
          }}
        />
      )}

      {themeSheetFor !== null && themeSheetFor === selectedConversationId && (
        <ThemeSheet
          key={themeSheetFor}
          current={activeConversation?.theme ?? null}
          onClose={() => setThemeSheetFor(null)}
          onSave={(choice) => handleSaveTheme(themeSheetFor, choice)}
        />
      )}

      {forwardingMessage && (
        <ForwardDialog
          key={forwardingMessage.id}
          open
          preview={describeMessageForPreview(forwardingMessage)}
          conversations={forwardTargets}
          onClose={() => setForwardingMessage(null)}
          onForward={handleForward}
        />
      )}

      {sharingPost && (
        <ForwardDialog
          key={sharingPost.id}
          open
          title="Share post"
          sendLabel="Send to {name}"
          preview={
            sharingPost.caption?.trim() ||
            (sharingPost.isReel ? `🎬 ${t("Reel")}` : `📷 ${t("{name}'s post", { name: sharingPost.author.displayName })}`)
          }
          actions={
            <>
              <button
                type="button"
                onClick={() => void copyPostLink(sharingPost)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-(--surface-hover) px-3 py-1.5 text-xs font-medium text-(--text-primary) hover:brightness-110"
              >
                <Link aria-hidden="true" size={14} /> {t("Copy link")}
              </button>
              {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
                <button
                  type="button"
                  onClick={() => void shareElsewhere(sharingPost)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-(--surface-hover) px-3 py-1.5 text-xs font-medium text-(--text-primary) hover:brightness-110"
                >
                  <Share aria-hidden="true" size={14} /> {t("Share via…")}
                </button>
              )}
            </>
          }
          conversations={forwardTargets}
          onClose={() => setSharingPost(null)}
          onForward={sharePostTo}
        />
      )}

      {viewerImageId !== null && (
        <ImageViewer
          images={activeImages}
          startId={viewerImageId}
          onClose={() => setViewerImageId(null)}
        />
      )}

      {call.phase !== "idle" && (
        <CallOverlay
          call={call}
          peerName={callPeer?.displayName ?? "Someone"}
          peerAvatarUrl={callPeer?.avatarUrl ?? null}
          onAccept={() => {
            void acceptCall().then((errorMessage) => {
              if (errorMessage) {
                setToast(errorMessage);
              }
            });
          }}
          onDecline={declineCall}
          onHangUp={hangUp}
          onToggleMute={toggleMute}
          onToggleCamera={toggleCamera}
          onToggleScreenShare={() => {
            void toggleScreenShare().then(reportCallError);
          }}
        />
      )}

      {groupCall.phase !== "idle" && (
        <GroupCallOverlay
          call={groupCall}
          groupName={
            conversations.find((conversation) => conversation.id === groupCall.conversationId)
              ?.name ?? "Group call"
          }
          personFor={(userId) => {
            if (userId === "me" || userId === profile?.id) {
              return { name: "You", avatarUrl: profile?.avatarUrl ?? null };
            }

            const member = (membersByConversation[groupCall.conversationId ?? ""] ?? []).find(
              (item) => item.user.id === userId,
            );

            return {
              name: member?.user.displayName ?? "Member",
              avatarUrl: member?.user.avatarUrl ?? null,
            };
          }}
          onLeave={leaveGroupCall}
          onToggleMute={toggleGroupMute}
          onToggleCamera={toggleGroupCamera}
          onToggleScreenShare={() => {
            void toggleGroupScreenShare().then(reportCallError);
          }}
        />
      )}

      {friendsTab !== null && (
        <FriendsDialog
          open
          initialTab={friendsTab}
          onClose={() => setFriendsTab(null)}
          overview={friendsOverview}
          onChanged={refreshFriends}
          onMessage={handleMessageFriend}
          isOnline={(userId) => onlineSet.has(userId)}
        />
      )}

      {isNotificationsOpen && (
        <NotificationsDialog
          open
          onClose={() => setIsNotificationsOpen(false)}
          incomingRequests={friendsOverview?.incoming ?? []}
          unreadConversations={unreadConversationItems}
          onOpenConversation={(conversationId) => {
            setIsNotificationsOpen(false);
            void handleSelectConversation(conversationId);
          }}
          onFriendsChanged={refreshFriends}
          activity={activity}
          onOpenActivity={(item) => {
            setIsNotificationsOpen(false);
            openFeedRoute(
              item.postId
                ? { kind: "post", id: item.postId }
                : { kind: "profile", id: item.actor.id },
            );
          }}
        />
      )}

      {isCreateStoryOpen && (
        <CreateStoryDialog
          open
          onClose={() => setIsCreateStoryOpen(false)}
          onCreate={createStory}
        />
      )}

      {isGoingLive && (
        <LiveHostScreen
          onClose={() => {
            setIsGoingLive(false);
            void reloadLives();
          }}
        />
      )}

      {watchingLiveId && (
        <LiveViewerScreen
          key={watchingLiveId}
          liveId={watchingLiveId}
          onClose={() => {
            setWatchingLiveId(null);
            void reloadLives();
          }}
        />
      )}

      {storyViewer && profile && (
        <StoryViewer
          groups={storyViewer.groups}
          startUserId={storyViewer.startUserId}
          currentUserId={profile.id}
          onClose={() => {
            setStoryViewer(null);
            void reloadStories();
          }}
          onSeen={markStorySeen}
          onDelete={async (storyId) => {
            const result = await requestJson(
              `/api/stories/${encodeURIComponent(storyId)}`,
              { method: "DELETE" },
              "Could not delete the story",
            );
            return result.ok ? null : result.message;
          }}
          loadViewers={async (storyId) => {
            const result = await requestJson(
              `/api/stories/${encodeURIComponent(storyId)}`,
              { method: "GET" },
              "Could not load viewers",
            );
            return result.ok ? (result.data as StoryViewerEntry[]) : [];
          }}
          onReply={async (storyId, input) => {
            const result = await requestJson(
              `/api/stories/${encodeURIComponent(storyId)}/reply`,
              { method: "POST", body: JSON.stringify(input) },
              t("Could not send the reply"),
            );

            if (!result.ok) {
              return result.message;
            }

            // The chat may be new, and its preview changed.
            void fetchConversations()
              .then(setConversations)
              .catch(() => undefined);

            return null;
          }}
        />
      )}

      {isFoldersOpen && (
        <FoldersDialog
          open
          folders={folders}
          onClose={() => setIsFoldersOpen(false)}
          onCreate={(name) =>
            folderRequest("/api/folders", { method: "POST", body: JSON.stringify({ name }) }, t("Could not create the folder"))
          }
          onRename={(folderId, name) =>
            folderRequest(
              `/api/folders/${encodeURIComponent(folderId)}`,
              { method: "PATCH", body: JSON.stringify({ name }) },
              t("Could not rename the folder"),
            )
          }
          onDelete={async (folderId) => {
            const failure = await folderRequest(
              `/api/folders/${encodeURIComponent(folderId)}`,
              { method: "DELETE" },
              t("Could not delete the folder"),
            );

            if (!failure) {
              setConversations((current) =>
                current.map((conversation) =>
                  conversation.settings?.folderId === folderId
                    ? { ...conversation, settings: { ...conversation.settings, folderId: null } }
                    : conversation,
                ),
              );
            }

            return failure;
          }}
        />
      )}

      {messageListMode !== null && (
        <MessageListDialog
          mode={messageListMode}
          conversationNames={conversationNames}
          onClose={() => setMessageListMode(null)}
          onOpenMessage={openMessage}
          onUnstar={(messageId) => void handleStarMessage(messageId, false)}
        />
      )}

      {reportTarget && (
        <ReportDialog
          target={reportTarget}
          onClose={() => setReportTarget(null)}
          onSubmit={async (input) => {
            const result = await requestJson(
              "/api/reports",
              { method: "POST", body: JSON.stringify(input) },
              t("Could not send the report"),
            );
            return result.ok ? null : result.message;
          }}
          onBlock={(userId) => {
            void friendActions.block(userId).then((failure) => {
              refreshFriends();
              setToast(failure ?? t("Blocked"));
            });
          }}
        />
      )}

      {isStatusOpen && (
        <StatusDialog
          open
          current={profile?.status}
          onClose={() => setIsStatusOpen(false)}
          onSave={async (status) => {
            const result = await requestJson(
              "/api/profile",
              { method: "PATCH", body: JSON.stringify({ status }) },
              "Could not save your status",
            );

            if (!result.ok) {
              return result.message;
            }

            const updated = result.data as Profile;
            setProfile((current) =>
              current ? { ...current, status: updated.status } : current,
            );
            return null;
          }}
        />
      )}

      {isSettingsOpen && (
        <ProfileSettingsDialog
          open
          profile={profile}
          openSupport={isSupportOpen}
          onClose={() => {
            setIsSettingsOpen(false);
            setIsSupportOpen(false);
          }}
          onAccountDeleted={() => router.replace("/auth/login")}
          onProfileChange={(updated) => {
            setProfile(updated);
            // Refresh my name/photo in the open group's member list.
            setMembersVersion((version) => version + 1);
          }}
        />
      )}

      {/* Once the list is shown, so measuring never delays it. */}
      {!isLoadingConversations && <PerformanceReporter />}
    </AppShell>
  );
}