"use client";

import { useSyncExternalStore } from "react";
import { preload } from "react-dom";

import ChatApp from "@/components/app/ChatApp";
import { StartScreen } from "@/components/app/StartScreen";

const neverChanges = () => () => undefined;

/**
 * The chat app runs in the browser only: it needs the signed-in
 * session, realtime and local settings (language, theme). The
 * server sends its outline in its place.
 *
 * It is a normal import, not dynamic(…, { ssr: false }): that one
 * starts downloading the app only after the page's own scripts
 * have downloaded and run.
 */
export default function HomePage() {
  const inBrowser = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );

  // The first thing the app asks for: ask while its code downloads.
  preload("/api/conversations", { as: "fetch", crossOrigin: "anonymous" });

  if (inBrowser) {
    return <ChatApp />;
  }

  return <StartScreen />;
}
