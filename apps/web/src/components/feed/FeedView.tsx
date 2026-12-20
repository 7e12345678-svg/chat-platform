"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Camera, Clapperboard, House, ImageIcon, Plus, Search, type LucideIcon } from "lucide-react";

import { SuggestionCard } from "@/components/friends/FriendSuggestions";
import { Avatar } from "@/components/ui/Avatar";
import { usePullToRefresh } from "@/components/ui/usePullToRefresh";
import { t } from "@/lib/i18n";
import type { ApiPost } from "@/lib/posts-shared";
import { apiRequest, formatScheduled } from "@/lib/posts-client";
import { getInitial, type Profile } from "@/lib/profiles/profile";

import { CreatePostDialog } from "./CreatePostDialog";
import { ShareContext } from "./FeedContext";
import { FeedSearch } from "./FeedSearch";
import { PostCard } from "./PostCard";
import { ProfilePage } from "./ProfilePage";
import { ReelsView } from "./ReelsView";
import { useInView, usePostPages } from "./usePostPages";

/* ============================================================
 * FEED
 *
 * Home (public posts, me, friends), Reels, Search/Explore,
 * profile pages and single posts (from notifications). The back
 * button walks back through what was opened.
 * ============================================================ */

export type FeedRoute =
  | { kind: "home" }
  | { kind: "reels" }
  | { kind: "explore"; tag?: string | null }
  | { kind: "profile"; id: string }
  | { kind: "post"; id: string };

export interface FeedViewProps {
  me: Profile | null;
  /** Where to start (e.g. a notification's post). */
  initialRoute?: FeedRoute;
  /** Mobile: back to the chat list. */
  onBack?: () => void;
  onReport: (post: ApiPost) => void;
  onToast: (message: string) => void;
  /** Start a direct chat from a profile. */
  onMessage?: (profile: Profile) => void;
  /** Share a post to a chat (adds Share buttons). */
  onShare?: (post: ApiPost) => void;
  /** The page shown changed (for the mobile tab bar). */
  onRouteChange?: (route: FeedRoute) => void;
  /** Few friends yet: suggest people at the top of the home feed. */
  suggestFriends?: boolean;
  /** A friend request was sent from the feed. */
  onFriendsChanged?: () => void;
}

const routeKey = (route: FeedRoute) =>
  route.kind === "explore" ? `explore:${route.tag ?? ""}` : "id" in route ? `${route.kind}:${route.id}` : route.kind;

export function FeedView({
  me,
  initialRoute = { kind: "home" },
  onBack,
  onReport,
  onToast,
  onMessage,
  onShare,
  onRouteChange,
  suggestFriends = false,
  onFriendsChanged,
}: FeedViewProps) {
  const [stack, setStack] = useState<FeedRoute[]>([initialRoute]);
  const [compose, setCompose] = useState<null | {
    pick: boolean;
    reel: boolean;
  }>(null);
  const [created, setCreated] = useState<ApiPost | null>(null);
  /** Bumped by pull-to-refresh: reloads the page shown. */
  const [refreshKey, setRefreshKey] = useState(0);
  const [attachPull, pullIndicator] = usePullToRefresh<HTMLDivElement>(async () => {
    setRefreshKey((key) => key + 1);
    // Let the new page start loading before the spinner goes.
    await new Promise((resolve) => window.setTimeout(resolve, 600));
  });
  const route = stack[stack.length - 1];

  useEffect(() => {
    onRouteChange?.(route);
  }, [route, onRouteChange]);

  const go = (next: FeedRoute) =>
    setStack((current) => (routeKey(current[current.length - 1]) === routeKey(next) ? current : [...current, next]));
  const openProfile = (idOrUsername: string) => go({ kind: "profile", id: idOrUsername });
  const openTag = (tag: string) => go({ kind: "explore", tag });
  const back = () => (stack.length > 1 ? setStack(stack.slice(0, -1)) : onBack?.());

  const shared = {
    me,
    onOpenProfile: openProfile,
    onOpenTag: openTag,
    onReport,
    onToast,
  };
  const tabs: { route: FeedRoute; label: string; Icon: LucideIcon }[] = [
    { route: { kind: "home" }, label: t("Home"), Icon: House },
    { route: { kind: "reels" }, label: t("Reels"), Icon: Clapperboard },
    { route: { kind: "explore" }, label: t("Search"), Icon: Search },
  ];

  const title =
    route.kind === "explore" && route.tag
      ? `#${route.tag}`
      : route.kind === "post"
        ? t("Post")
        : route.kind === "profile"
          ? t("Profile")
          : route.kind === "explore"
            ? t("Search")
            : t("Feed");

  return (
    <ShareContext.Provider value={onShare ?? null}>
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b border-(--border) px-3">
          {(stack.length > 1 || onBack) && (
            <button
              type="button"
              onClick={back}
              aria-label={t("Back")}
              className={[
                "rounded-md p-1.5 text-(--text-secondary) hover:bg-(--surface-hover)",
                // Phones switch pages with the tab bar; back is only for opened pages.
                stack.length > 1 ? "" : "hidden md:block",
              ].join(" ")}
            >
              <ArrowLeft aria-hidden="true" size={20} />
            </button>
          )}
          <h1 className="truncate text-lg font-semibold text-(--text-primary)">{title}</h1>

          <nav aria-label={t("Feed sections")} className="mx-auto hidden gap-1 md:flex">
            {tabs.map((tab) => (
              <button
                key={tab.route.kind}
                type="button"
                aria-current={route.kind === tab.route.kind && stack.length === 1 ? "page" : undefined}
                onClick={() => setStack([tab.route])}
                className={[
                  "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium",
                  route.kind === tab.route.kind
                    ? "bg-(--surface-active) text-(--text-primary)"
                    : "text-(--text-secondary) hover:bg-(--surface-hover)",
                ].join(" ")}
              >
                <tab.Icon aria-hidden="true" size={16} />
                {tab.label}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCompose({ pick: false, reel: route.kind === "reels" })}
              aria-label={t("Create post")}
              className="flex items-center gap-1 rounded-lg bg-(--primary) px-3 py-1.5 text-sm font-medium text-white hover:brightness-110"
            >
              <Plus aria-hidden="true" size={16} /> {t("Post")}
            </button>
            {me && (
              <button type="button" onClick={() => openProfile(me.id)} aria-label={t("My profile")} className="rounded-full">
                <Avatar src={me.avatarUrl ?? undefined} fallback={getInitial(me.displayName)} size="sm" />
              </button>
            )}
          </div>
        </header>

        {route.kind === "reels" ? (
          <div className="min-h-0 flex-1">
            <ReelsView {...shared} query="feed=reels" onCreateReel={() => setCompose({ pick: true, reel: true })} />
          </div>
        ) : (
          <div ref={attachPull} className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain" data-feed-scroll>
            {pullIndicator}
            <div key={refreshKey} className="mx-auto w-full max-w-xl space-y-4 px-3 py-4 sm:px-4">
              {route.kind === "home" && (
                <HomeFeed
                  key="home"
                  {...shared}
                  created={created}
                  onCompose={(options) => setCompose(options)}
                  suggestFriends={suggestFriends}
                  onFriendsChanged={onFriendsChanged}
                />
              )}
              {route.kind === "explore" && <FeedSearch key={routeKey(route)} tag={route.tag ?? null} {...shared} />}
              {route.kind === "profile" && (
                <ProfilePage
                  key={route.id}
                  idOrUsername={route.id}
                  created={created}
                  onCompose={(options) => setCompose(options)}
                  onMessage={onMessage}
                  {...shared}
                />
              )}
              {route.kind === "post" && <SinglePost key={route.id} postId={route.id} {...shared} />}
            </div>
          </div>
        )}

        <CreatePostDialog
          open={compose !== null}
          pickOnOpen={compose?.pick}
          reel={compose?.reel}
          me={me}
          onClose={() => setCompose(null)}
          onCreated={(post) => {
            setCreated(post);
            onToast(
              post.isDraft
                ? t("Saved to drafts")
                : post.scheduledFor
                  ? t("Scheduled for {time}", { time: formatScheduled(post.scheduledFor) })
                  : post.isReel
                    ? t("Reel shared")
                    : t("Post shared"),
            );
          }}
        />
      </div>
    </ShareContext.Provider>
  );
}

interface SharedProps {
  me: Profile | null;
  onOpenProfile: (idOrUsername: string) => void;
  onOpenTag: (tag: string) => void;
  onReport: (post: ApiPost) => void;
  onToast: (message: string) => void;
}

/* ---------------- home ---------------- */

function HomeFeed({
  me,
  created,
  onCompose,
  onOpenProfile,
  onOpenTag,
  onReport,
  onToast,
  suggestFriends,
  onFriendsChanged,
}: SharedProps & {
  created: ApiPost | null;
  onCompose: (options: { pick: boolean; reel: boolean }) => void;
  suggestFriends: boolean;
  onFriendsChanged?: () => void;
}) {
  const pages = usePostPages("feed=home");
  const [seenCreated, setSeenCreated] = useState(created);
  const sentinel = useInView<HTMLDivElement>(pages.loadMore, pages.hasMore);

  if (created && created !== seenCreated) {
    setSeenCreated(created);
    // Drafts and scheduled posts aren't in the feed (yet).
    if (!created.isDraft && !created.scheduledFor) pages.prepend(created);
  }

  return (
    <>
      <div className="rounded-2xl border border-(--border) bg-(--surface) p-3">
        <div className="flex items-center gap-3">
          <Avatar src={me?.avatarUrl ?? undefined} fallback={getInitial(me?.displayName)} size="md" />
          <button
            type="button"
            onClick={() => onCompose({ pick: false, reel: false })}
            className="h-10 flex-1 truncate rounded-full bg-(--background) px-4 text-left text-sm text-(--text-muted) hover:bg-(--surface-hover)"
          >
            {t("What's on your mind, {name}?", { name: me?.displayName ?? "" })}
          </button>
        </div>
        <div className="mt-2 flex border-t border-(--border) pt-2">
          <button
            type="button"
            onClick={() => onCompose({ pick: true, reel: false })}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            <ImageIcon aria-hidden="true" size={18} className="text-emerald-500" /> {t("Photo/video")}
          </button>
          <button
            type="button"
            onClick={() => onCompose({ pick: true, reel: true })}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            <Clapperboard aria-hidden="true" size={18} className="text-pink-500" /> {t("Reel")}
          </button>
        </div>
      </div>

      {suggestFriends && (
        <SuggestionCard onOpenProfile={onOpenProfile} onError={onToast} onFriendsChanged={onFriendsChanged} />
      )}

      {pages.loading ? (
        <div className="flex justify-center py-10">
          <div
            aria-label={t("Loading")}
            className="h-7 w-7 animate-spin rounded-full border-2 border-(--border) border-t-(--primary)"
          />
        </div>
      ) : pages.failed && pages.posts.length === 0 ? (
        <div className="space-y-3 py-10 text-center">
          <p className="text-sm text-(--text-secondary)">{t("Failed to load posts")}</p>
          <button
            type="button"
            onClick={pages.retry}
            className="rounded-lg bg-(--surface-hover) px-4 py-2 text-sm text-(--text-primary)"
          >
            {t("Try again")}
          </button>
        </div>
      ) : pages.posts.length === 0 ? (
        <div className="space-y-2 py-12 text-center">
          <Camera aria-hidden="true" size={40} className="mx-auto text-(--text-muted)" />
          <p className="text-sm font-medium text-(--text-primary)">{t("No posts yet")}</p>
          <p className="text-sm text-(--text-secondary)">{t("Be the first to share a photo or video.")}</p>
        </div>
      ) : (
        pages.posts.map((post) => (
          <PostCard
            key={post.id}
            post={post}
            me={me}
            onChange={pages.update}
            onDeleted={(postId) => {
              pages.remove(postId);
              onToast(t("Post deleted"));
            }}
            onReport={onReport}
            onOpenProfile={onOpenProfile}
            onOpenTag={onOpenTag}
            onError={onToast}
            onToast={onToast}
          />
        ))
      )}

      {pages.hasMore && <div ref={sentinel} aria-hidden="true" className="h-10" />}
    </>
  );
}

/* ---------------- one post ---------------- */

function SinglePost({ postId, me, onOpenProfile, onOpenTag, onReport, onToast }: SharedProps & { postId: string }) {
  const [post, setPost] = useState<ApiPost | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");

  useEffect(() => {
    let cancelled = false;

    void apiRequest<ApiPost>(`/api/posts/${encodeURIComponent(postId)}`, {}, "Failed to load the post").then((result) => {
      if (cancelled) return;
      setPost(result.ok ? result.data : null);
      setState(result.ok ? "ready" : "missing");
    });

    return () => {
      cancelled = true;
    };
  }, [postId]);

  if (state === "loading") {
    return (
      <div className="flex justify-center py-10">
        <div
          aria-label={t("Loading")}
          className="h-7 w-7 animate-spin rounded-full border-2 border-(--border) border-t-(--primary)"
        />
      </div>
    );
  }

  if (!post) {
    return <p className="py-16 text-center text-sm text-(--text-secondary)">{t("This post isn't available anymore")}</p>;
  }

  return (
    <PostCard
      post={post}
      me={me}
      showComments
      onChange={setPost}
      onDeleted={() => {
        setPost(null);
        onToast(t("Post deleted"));
      }}
      onReport={onReport}
      onOpenProfile={onOpenProfile}
      onOpenTag={onOpenTag}
      onError={onToast}
      onToast={onToast}
    />
  );
}
