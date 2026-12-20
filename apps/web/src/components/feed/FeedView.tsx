"use client";

import { useEffect, useRef, useState } from "react";

import { Avatar } from "@/components/ui/Avatar";
import { t } from "@/lib/i18n";
import type { ApiPost } from "@/lib/posts-shared";
import { apiRequest } from "@/lib/posts-client";
import { getInitial, type Profile } from "@/lib/profiles/profile";

import { CreatePostDialog } from "./CreatePostDialog";
import { PostCard } from "./PostCard";

/* ============================================================
 * FEED PAGE
 *
 * Home: my posts and my friends' posts, newest first, with a
 * composer on top. Clicking a name opens that person's posts
 * as a photo grid; a tile opens the post with its comments.
 * ============================================================ */

export interface FeedViewProps {
  me: Profile | null;
  /** Mobile: back to the chat list. */
  onBack?: () => void;
  onReport: (post: ApiPost) => void;
  onToast: (message: string) => void;
}

type FeedMode = { kind: "home" } | { kind: "profile"; user: Profile };

interface PostPage {
  posts: ApiPost[];
  nextCursor: string | null;
}

export function FeedView({ me, onBack, onReport, onToast }: FeedViewProps) {
  const [mode, setMode] = useState<FeedMode>({ kind: "home" });
  const [createOpen, setCreateOpen] = useState<null | { pick: boolean }>(null);
  // A post I just shared, handed to the list on screen.
  const [created, setCreated] = useState<ApiPost | null>(null);

  const modeKey = mode.kind === "home" ? "home" : `user:${mode.user.id}`;
  const openAuthor = (user: Profile) => setMode({ kind: "profile", user });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b border-(--border) px-4">
        {(mode.kind === "profile" || onBack) && (
          <button
            type="button"
            onClick={() => (mode.kind === "profile" ? setMode({ kind: "home" }) : onBack?.())}
            aria-label={t("Back")}
            className="rounded-md px-2 py-1 text-lg text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            ←
          </button>
        )}
        <h1 className="truncate text-lg font-semibold text-(--text-primary)">
          {mode.kind === "home" ? t("Feed") : mode.user.displayName}
        </h1>
        <div className="ml-auto flex gap-1">
          {mode.kind === "home" && me && (
            <button
              type="button"
              onClick={() => openAuthor(me)}
              className="rounded-lg px-3 py-1.5 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
            >
              {t("My posts")}
            </button>
          )}
          <button
            type="button"
            onClick={() => setCreateOpen({ pick: false })}
            aria-label={t("Create post")}
            className="rounded-lg bg-(--primary) px-3 py-1.5 text-sm font-medium text-white hover:brightness-110"
          >
            ＋ {t("Post")}
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto" data-feed-scroll>
        <PostsPane
          key={modeKey}
          mode={mode}
          me={me}
          created={created}
          onCompose={(pick) => setCreateOpen({ pick })}
          onOpenAuthor={openAuthor}
          onReport={onReport}
          onToast={onToast}
        />
      </div>

      <CreatePostDialog
        open={createOpen !== null}
        pickOnOpen={createOpen?.pick}
        me={me}
        onClose={() => setCreateOpen(null)}
        onCreated={(post) => {
          setCreated(post);
          onToast(t("Post shared"));
        }}
      />
    </div>
  );
}

/* ============================================================
 * LIST / GRID (remounted per mode, so it starts loading)
 * ============================================================ */

function PostsPane({
  mode,
  me,
  created,
  onCompose,
  onOpenAuthor,
  onReport,
  onToast,
}: {
  mode: FeedMode;
  me: Profile | null;
  created: ApiPost | null;
  onCompose: (pick: boolean) => void;
  onOpenAuthor: (user: Profile) => void;
  onReport: (post: ApiPost) => void;
  onToast: (message: string) => void;
}) {
  const [posts, setPosts] = useState<ApiPost[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [openPostId, setOpenPostId] = useState<string | null>(null);
  const [seenCreated, setSeenCreated] = useState<ApiPost | null>(created);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);

  const userId = mode.kind === "profile" ? mode.user.id : null;
  const isMe = mode.kind === "profile" && mode.user.id === me?.id;

  // A new post of mine goes on top (home, or my own grid).
  if (created && created !== seenCreated) {
    setSeenCreated(created);

    if ((mode.kind === "home" || isMe) && !posts.some((post) => post.id === created.id)) {
      setPosts([created, ...posts]);
    }
  }

  const fetchPage = (before: string | null) => {
    const params = new URLSearchParams();
    if (userId) params.set("userId", userId);
    if (before) params.set("before", before);

    return apiRequest<PostPage>(`/api/posts?${params}`, {}, "Failed to load posts");
  };

  const applyPage = (result: Awaited<ReturnType<typeof fetchPage>>) => {
    loadingRef.current = false;
    setLoading(false);

    if (!result.ok) {
      setFailed(true);
      return;
    }

    setFailed(false);
    setCursor(result.data.nextCursor);
    setPosts((current) => {
      const known = new Set(current.map((post) => post.id));
      return [...current, ...result.data.posts.filter((post) => !known.has(post.id))];
    });
  };

  const load = (before: string | null) => {
    if (loadingRef.current) return;

    loadingRef.current = true;
    void fetchPage(before).then(applyPage);
  };

  useEffect(() => {
    loadingRef.current = true;
    void fetchPage(null).then(applyPage);
    // Runs once: this pane is remounted for every mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load the next page when the bottom comes into view.
  useEffect(() => {
    const sentinel = sentinelRef.current;

    if (!sentinel || !cursor || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        load(cursor);
      }
    });

    observer.observe(sentinel);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor]);

  const updatePost = (next: ApiPost) =>
    setPosts((current) => current.map((post) => (post.id === next.id ? next : post)));
  const removePost = (postId: string) => {
    setPosts((current) => current.filter((post) => post.id !== postId));
    setOpenPostId(null);
    onToast(t("Post deleted"));
  };

  const cardProps = (post: ApiPost) => ({
    post,
    me,
    onChange: updatePost,
    onDeleted: removePost,
    onReport,
    onOpenAuthor: (user: Profile) => {
      setOpenPostId(null);
      onOpenAuthor(user);
    },
    onError: onToast,
  });

  const openPost = posts.find((post) => post.id === openPostId) ?? null;

  return (
    <div className="mx-auto w-full max-w-xl space-y-4 px-3 py-4 sm:px-4">
      {mode.kind === "home" ? (
        <Composer me={me} onCompose={onCompose} />
      ) : (
        <ProfileHeader user={mode.user} isMe={isMe} postCount={posts.length} more={Boolean(cursor)} onCompose={onCompose} />
      )}

      {loading ? (
        <div className="flex justify-center py-10">
          <div aria-label={t("Loading")} className="h-7 w-7 animate-spin rounded-full border-2 border-(--border) border-t-(--primary)" />
        </div>
      ) : failed && posts.length === 0 ? (
        <div className="space-y-3 py-10 text-center">
          <p className="text-sm text-(--text-secondary)">{t("Failed to load posts")}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void load(null);
            }}
            className="rounded-lg bg-(--surface-hover) px-4 py-2 text-sm text-(--text-primary)"
          >
            {t("Try again")}
          </button>
        </div>
      ) : posts.length === 0 ? (
        <div className="space-y-2 py-12 text-center">
          <p className="text-4xl">📷</p>
          <p className="text-sm font-medium text-(--text-primary)">
            {mode.kind === "home" ? t("No posts yet") : isMe ? t("You haven't posted yet") : t("No posts to show")}
          </p>
          {mode.kind === "home" && (
            <p className="text-sm text-(--text-secondary)">{t("Share a photo or video, or add friends to see theirs.")}</p>
          )}
        </div>
      ) : mode.kind === "home" ? (
        posts.map((post) => <PostCard key={post.id} {...cardProps(post)} />)
      ) : (
        <PostGrid posts={posts} onOpen={setOpenPostId} />
      )}

      {cursor && <div ref={sentinelRef} aria-hidden="true" className="h-10" />}

      {openPost && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:items-center"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpenPostId(null);
          }}
        >
          <div role="dialog" aria-modal="true" aria-label={t("Post")} className="relative w-full max-w-xl">
            <button
              type="button"
              onClick={() => setOpenPostId(null)}
              aria-label={t("Close")}
              className="absolute -top-2 right-0 z-10 -translate-y-full rounded-full bg-black/60 px-3 py-1 text-sm text-white"
            >
              ✕
            </button>
            <PostCard {...cardProps(openPost)} showComments />
          </div>
        </div>
      )}
    </div>
  );
}

function Composer({ me, onCompose }: { me: Profile | null; onCompose: (pick: boolean) => void }) {
  return (
    <div className="rounded-2xl border border-(--border) bg-(--surface) p-3">
      <div className="flex items-center gap-3">
        <Avatar src={me?.avatarUrl ?? undefined} fallback={getInitial(me?.displayName)} size="md" />
        <button
          type="button"
          onClick={() => onCompose(false)}
          className="h-10 flex-1 truncate rounded-full bg-(--background) px-4 text-left text-sm text-(--text-muted) hover:bg-(--surface-hover)"
        >
          {t("What's on your mind, {name}?", { name: me?.displayName ?? "" })}
        </button>
      </div>
      <div className="mt-2 flex border-t border-(--border) pt-2">
        <button
          type="button"
          onClick={() => onCompose(true)}
          className="flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium text-(--text-secondary) hover:bg-(--surface-hover)"
        >
          🖼️ {t("Photo/video")}
        </button>
      </div>
    </div>
  );
}

function ProfileHeader({
  user,
  isMe,
  postCount,
  more,
  onCompose,
}: {
  user: Profile;
  isMe: boolean;
  postCount: number;
  more: boolean;
  onCompose: (pick: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-(--border) bg-(--surface) p-4">
      <Avatar src={user.avatarUrl ?? undefined} fallback={getInitial(user.displayName)} size="xl" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-lg font-semibold text-(--text-primary)">{user.displayName}</p>
        <p className="truncate text-sm text-(--text-muted)">@{user.username}</p>
        {postCount > 0 && (
          <p className="mt-1 text-sm text-(--text-secondary)">
            {more ? t("{n}+ posts", { n: postCount }) : postCount === 1 ? t("1 post") : t("{n} posts", { n: postCount })}
          </p>
        )}
      </div>
      {isMe && (
        <button
          type="button"
          onClick={() => onCompose(true)}
          className="rounded-lg bg-(--primary) px-3 py-2 text-sm font-medium text-white hover:brightness-110"
        >
          🖼️ {t("New post")}
        </button>
      )}
    </div>
  );
}

/** Square tiles: first photo/video, or the caption for text posts. */
function PostGrid({ posts, onOpen }: { posts: ApiPost[]; onOpen: (postId: string) => void }) {
  return (
    <ul className="grid grid-cols-3 gap-1" aria-label={t("Posts")}>
      {posts.map((post) => {
        const first = post.media[0];

        return (
          <li key={post.id}>
            <button
              type="button"
              onClick={() => onOpen(post.id)}
              aria-label={t("Open post")}
              className="group relative block aspect-square w-full overflow-hidden rounded-md bg-(--surface-hover)"
            >
              {first?.url ? (
                first.kind === "video" ? (
                  <video src={first.url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={first.url} alt="" loading="lazy" className="h-full w-full object-cover" />
                )
              ) : (
                <span className="line-clamp-5 p-2 text-left text-xs text-(--text-primary)">{post.caption}</span>
              )}
              <span className="absolute right-1.5 top-1.5 flex gap-1 text-xs text-white drop-shadow">
                {first?.kind === "video" && <span aria-label={t("Video")}>▶</span>}
                {post.media.length > 1 && <span aria-label={t("Several photos")}>❐</span>}
              </span>
              <span className="absolute inset-0 flex items-center justify-center gap-3 bg-black/40 text-sm font-semibold text-white opacity-0 transition group-hover:opacity-100">
                <span>❤️ {post.likeCount}</span>
                <span>💬 {post.commentCount}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
