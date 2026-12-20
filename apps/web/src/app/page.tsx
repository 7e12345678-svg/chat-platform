"use client";

import dynamic from "next/dynamic";

/**
 * The chat app runs in the browser only: it needs the signed-in
 * session, realtime and local settings (language, theme), so
 * server-rendering it would only show a placeholder anyway.
 */
const ChatApp = dynamic(() => import("@/components/app/ChatApp"), {
  ssr: false,
  loading: () => (
    <div className="flex h-dvh items-center justify-center bg-(--background)">
      <div
        aria-label="Loading"
        className="h-8 w-8 animate-spin rounded-full border-2 border-(--border) border-t-(--primary)"
      />
    </div>
  ),
});

export default function HomePage() {
  return <ChatApp />;
}
