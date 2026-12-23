"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Bell, LayoutDashboard, LogOut, MessageCircle, Newspaper, Settings, ShieldCheck, Users } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { t } from "@/lib/i18n";
import { clearOfflineData } from "@/lib/offline";
import { formatStatus, getInitial, type Profile } from "@/lib/profiles/profile";

/* ============================================================
   SIDEBAR
   ============================================================ */

export interface SidebarProps {
  /** The signed-in user's profile (loaded by the page). */
  profile?: Profile | null;
  /** True while this user is in the online presence channel. */
  isOnline?: boolean;
  onOpenSettings?: () => void;
  onNewGroup?: () => void;
  onOpenFriends?: () => void;
  onOpenNotifications?: () => void;
  /** Incoming friend requests (badge on Friends). */
  friendRequestCount?: number;
  /** Unread messages + friend requests (badge on Notifications). */
  notificationCount?: number;
  /** Open the "Set a status" dialog. */
  onSetStatus?: () => void;
  /** Show the links to the /admin pages. */
  isAdmin?: boolean;
  /** Which main page is showing. */
  activeView?: "messages" | "feed";
  onOpenMessages?: () => void;
  onOpenFeed?: () => void;
}

function Badge({ count, label }: { count: number; label: string }) {
  if (count <= 0) {
    return null;
  }

  return (
    <span
      aria-label={`${count} ${t(label)}`}
      className="ml-auto rounded-full bg-(--primary) px-2 py-0.5 text-[11px] font-semibold leading-none text-white"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/**
 * Sidebar
 *
 * Branding, main navigation, a "New group" shortcut and the
 * current user (with settings and logout).
 */
export function Sidebar({
  profile = null,
  isOnline = false,
  onOpenSettings,
  onNewGroup,
  onOpenFriends,
  onOpenNotifications,
  friendRequestCount = 0,
  notificationCount = 0,
  onSetStatus,
  isAdmin = false,
  activeView = "messages",
  onOpenMessages,
  onOpenFeed,
}: SidebarProps = {}) {
  const navClass = (active: boolean) =>
    active
      ? "flex w-full items-center gap-3 rounded-lg bg-[var(--surface-active)] px-3 py-2.5 text-sm font-medium text-[var(--text-primary)]"
      : "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]";

  const router = useRouter();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  async function handleLogout() {
    // Ignore repeated clicks while a logout request is running.
    if (isLoggingOut) {
      return;
    }

    setIsLoggingOut(true);

    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
      });

      if (!response.ok) {
        console.error("Logout failed:", response.status);
        setIsLoggingOut(false);
        return;
      }

      // Chats and posts kept for offline use belong to this account.
      await clearOfflineData();

      // Keep the button disabled while navigating away.
      router.push("/auth/login");
    } catch (error) {
      // Network error: avoid an unhandled promise rejection.
      console.error("Logout request failed:", error);
      setIsLoggingOut(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">

      {/* ======================================================
         BRAND
         ====================================================== */}

      <div className="flex h-[var(--header-height)] shrink-0 items-center border-b border-[var(--border)] px-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--primary)] font-bold text-white">
            C
          </div>

          <div>
            <p className="text-sm font-semibold">
              Chat Platform
            </p>

            <p className="text-xs text-[var(--text-muted)]">
              {t("Communication")}
            </p>
          </div>
        </div>
      </div>


      {/* ======================================================
         NAVIGATION
         ====================================================== */}

      <nav className="space-y-1 p-3">

        <button
          type="button"
          onClick={onOpenMessages}
          aria-current={activeView === "messages" ? "page" : undefined}
          className={navClass(activeView === "messages")}
        >
          <MessageCircle aria-hidden="true" size={18} />
          {t("Messages")}
        </button>

        {onOpenFeed && (
          <button
            type="button"
            onClick={onOpenFeed}
            aria-current={activeView === "feed" ? "page" : undefined}
            className={navClass(activeView === "feed")}
          >
            <Newspaper aria-hidden="true" size={18} />
            {t("Feed")}
          </button>
        )}

        <button
          type="button"
          onClick={onOpenFriends}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
        >
          <Users aria-hidden="true" size={18} />
          {t("Friends")}
          <Badge count={friendRequestCount} label="friend requests" />
        </button>

        <button
          type="button"
          onClick={onOpenNotifications}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
        >
          <Bell aria-hidden="true" size={18} />
          {t("Notifications")}
          <Badge count={notificationCount} label="notifications" />
        </button>

        {isAdmin && (
          <>
            <Link href="/admin/dashboard" className={navClass(false)}>
              <LayoutDashboard aria-hidden="true" size={18} />
              {t("Dashboard")}
            </Link>
            <Link href="/admin" className={navClass(false)}>
              <ShieldCheck aria-hidden="true" size={18} />
              {t("Moderation")}
            </Link>
          </>
        )}

      </nav>


      {/* ======================================================
         GROUPS
         ====================================================== */}

      <div className="min-h-0 flex-1 overflow-y-auto px-3">
        <p className="mb-2 px-2 text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
          {t("Groups")}
        </p>

        <button
          type="button"
          onClick={onNewGroup}
          className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-(--surface-hover)"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-(--secondary) text-lg leading-none">
            +
          </div>

          <span className="truncate text-sm text-(--text-secondary)">
            {t("New group")}
          </span>
        </button>
      </div>


      {/* ======================================================
         CURRENT USER
         ====================================================== */}

      <div className="shrink-0 border-t border-[var(--border)] p-3">

        <div className="flex items-center gap-3 rounded-lg p-2">

          <Avatar
            src={profile?.avatarUrl ?? undefined}
            fallback={getInitial(profile?.displayName)}
            size="md"
            online={isOnline}
          />

          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-(--text-primary)">
              {profile?.displayName ?? "…"}
            </p>

            {onSetStatus ? (
              <button
                type="button"
                onClick={onSetStatus}
                title={profile?.status ? t("Change status") : t("Set a status")}
                className="block max-w-full truncate text-left text-xs text-(--text-muted) hover:text-(--text-primary)"
              >
                {profile?.status
                  ? formatStatus(profile.status)
                  : profile
                    ? `@${profile.username} · ${t("Set a status")}`
                    : ""}
              </button>
            ) : (
              <p className="truncate text-xs text-(--text-muted)">
                {profile ? `@${profile.username}` : ""}
              </p>
            )}
          </div>

          <button
  type="button"
  aria-label={t("Logout")}
  onClick={handleLogout}
  disabled={isLoggingOut}
  aria-busy={isLoggingOut}
  className="rounded-md p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
>
  <LogOut aria-hidden="true" size={18} />
</button>

          <button
            type="button"
            aria-label={t("User settings")}
            onClick={onOpenSettings}
            className="rounded-md p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Settings aria-hidden="true" size={18} />
          </button>

        </div>

      </div>

    </div>
  );
}