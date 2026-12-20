"use client";

import { createContext, useContext } from "react";

import type { ApiPost } from "@/lib/posts-shared";

/** Share a post (to a chat, or copy its link). Null: no Share button. */
export const ShareContext = createContext<((post: ApiPost) => void) | null>(null);

export const useSharePost = () => useContext(ShareContext);
