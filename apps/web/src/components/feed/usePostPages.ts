"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { ApiPost } from "@/lib/posts-shared";
import { apiRequest } from "@/lib/posts-client";

interface PostPage {
  posts: ApiPost[];
  nextCursor: string | null;
}

/**
 * Pages of /api/posts?<query>. Loads the first page on mount:
 * give the component using it a `key` per query so a new query
 * starts fresh.
 */
export function usePostPages(query: string) {
  const [posts, setPosts] = useState<ApiPost[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);

  const fetchPage = (before: string | null) => {
    const params = new URLSearchParams(query);
    if (before) params.set("before", before);
    return apiRequest<PostPage>(`/api/posts?${params}`, {}, "Failed to load posts");
  };

  const apply = (result: Awaited<ReturnType<typeof fetchPage>>) => {
    busy.current = false;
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
    if (busy.current) return;
    busy.current = true;
    void fetchPage(before).then(apply);
  };

  // Once per mount (the caller remounts per query).
  const loadFirstPage = useEffectEvent(() => {
    busy.current = true;
    void fetchPage(null).then(apply);
  });

  useEffect(() => {
    loadFirstPage();
  }, []);

  return {
    posts,
    setPosts,
    loading,
    failed,
    hasMore: cursor !== null,
    loadMore: () => {
      if (cursor) load(cursor);
    },
    retry: () => {
      setLoading(true);
      load(null);
    },
    update: (next: ApiPost) => setPosts((current) => current.map((post) => (post.id === next.id ? next : post))),
    remove: (postId: string) => setPosts((current) => current.filter((post) => post.id !== postId)),
    prepend: (post: ApiPost) =>
      setPosts((current) => (current.some((item) => item.id === post.id) ? current : [post, ...current])),
  };
}

/** Calls `onVisible` when the returned ref's element scrolls into view. */
export function useInView<T extends Element>(onVisible: () => void, enabled: boolean) {
  const ref = useRef<T>(null);
  const callback = useRef(onVisible);

  useEffect(() => {
    callback.current = onVisible;
  });

  useEffect(() => {
    const element = ref.current;

    if (!element || !enabled || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) callback.current();
    });

    observer.observe(element);
    return () => observer.disconnect();
  }, [enabled]);

  return ref;
}
