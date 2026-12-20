import { Bell, Clapperboard, House, MessageCircle, Newspaper, Search, Users } from "lucide-react";

import { AppShell } from "@/components/layout/AppShell";
import { ChatRowsOutline } from "@/components/layout/ChatRowsOutline";

const TABS = [MessageCircle, House, Clapperboard, Search, Bell];
const MENU = [MessageCircle, Newspaper, Users, Bell];
const bar = "rounded bg-(--surface-active)";

/**
 * The app in outline: part of the page itself, so it shows at once
 * while the app's code is still downloading. Same sizes as the real
 * screen, so nothing jumps when that takes its place. No words: only
 * the browser knows the language.
 */
export function StartScreen() {
  return (
    <div role="status" aria-label="Loading">
      <AppShell
        sidebar={
          <>
            <div className="flex h-(--header-height) shrink-0 items-center gap-3 border-b border-(--border) px-4">
              <div className="h-9 w-9 rounded-lg bg-(--surface-active)" />
              <div className={`h-4 w-28 ${bar}`} />
            </div>
            <div className="space-y-1 p-3">
              {MENU.map((Icon, index) => (
                <div key={index} className="flex h-10 items-center gap-3 px-3 text-(--text-muted)">
                  <Icon aria-hidden="true" size={18} />
                  <div className={`h-3 w-24 ${bar}`} />
                </div>
              ))}
            </div>
          </>
        }
      >
        <div className="flex min-h-0 flex-1">
          <div className="flex w-full shrink-0 flex-col border-r border-(--border) md:w-80">
            <div className="flex h-(--header-height) shrink-0 items-center border-b border-(--border) px-4">
              <div className={`h-5 w-28 ${bar}`} />
            </div>

            <div className="flex shrink-0 border-b border-(--border) px-3 py-3">
              <div className="flex w-16 flex-col items-center gap-2">
                <div className="m-1 h-10 w-10 rounded-full bg-(--surface-active)" />
                <div className={`h-3 w-12 ${bar}`} />
              </div>
            </div>

            <div className="shrink-0 px-4 pb-2 pt-3">
              <div className="h-10 rounded-lg border border-(--border) bg-(--surface)" />
            </div>
            <div className="flex shrink-0 gap-1 border-b border-(--border) px-3 pb-2">
              <div className="h-6 w-12 rounded-full bg-(--surface-active)" />
              <div className="h-6 w-16 rounded-full bg-(--surface)" />
            </div>

            <div className="min-h-0 flex-1 overflow-hidden p-2">
              <ChatRowsOutline />
            </div>
          </div>
        </div>

        <div className="flex shrink-0 border-t border-(--border) bg-(--surface) md:hidden">
          {TABS.map((Icon, index) => (
            <div key={index} className="flex min-h-14 flex-1 items-center justify-center pb-4 text-(--text-muted)">
              <Icon aria-hidden="true" size={24} strokeWidth={1.8} />
            </div>
          ))}
        </div>
      </AppShell>
    </div>
  );
}
