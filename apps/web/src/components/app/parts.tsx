"use client";

import { lazyPart } from "@/lib/lazy-part";

/* ============================================================
 * SCREENS AND DIALOGS THAT AREN'T SHOWN AT START
 *
 * The chat list and the open chat come first. Everything here
 * downloads when it is opened, or a moment after start while the
 * browser has nothing to do (preloadParts), so opening it still
 * feels instant and works offline.
 *
 * Show a part only while it is open: {open && <Part open … />}.
 * src/test/bundle.test.ts checks that nothing here slips back
 * into the first load.
 * ============================================================ */

const closes = { onDismiss: (props: { onClose: () => void }) => props.onClose() };

export const CallOverlay = lazyPart(() => import("@/components/calls/CallOverlay").then((module) => module.CallOverlay));

export const GroupCallOverlay = lazyPart(() =>
  import("@/components/calls/GroupCallOverlay").then((module) => module.GroupCallOverlay),
);

export const FeedView = lazyPart(() => import("@/components/feed/FeedView").then((module) => module.FeedView), {
  placeholder: (
    <div className="flex flex-1 items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-(--border) border-t-(--primary)" />
    </div>
  ),
  onDismiss: (props) => props.onBack?.(),
});

export const StoryViewer = lazyPart(
  () => import("@/components/stories/StoryViewer").then((module) => module.StoryViewer),
  closes,
);

export const LiveHostScreen = lazyPart(
  () => import("@/components/live/LiveHostScreen").then((module) => module.LiveHostScreen),
  closes,
);

export const LiveViewerScreen = lazyPart(
  () => import("@/components/live/LiveViewerScreen").then((module) => module.LiveViewerScreen),
  closes,
);

export const CreateStoryDialog = lazyPart(
  () => import("@/components/stories/CreateStoryDialog").then((module) => module.CreateStoryDialog),
  closes,
);

export const NotificationsDialog = lazyPart(
  () => import("@/components/notifications/NotificationsDialog").then((module) => module.NotificationsDialog),
  closes,
);

export const FriendsDialog = lazyPart(
  () => import("@/components/friends/FriendsDialog").then((module) => module.FriendsDialog),
  closes,
);

export const NewConversationDialog = lazyPart(
  () => import("@/components/chat/NewConversationDialog").then((module) => module.NewConversationDialog),
  closes,
);

export const ImageViewer = lazyPart(
  () => import("@/components/chat/ImageViewer").then((module) => module.ImageViewer),
  closes,
);

export const ForwardDialog = lazyPart(
  () => import("@/components/chat/ForwardDialog").then((module) => module.ForwardDialog),
  closes,
);

export const StickerPicker = lazyPart(
  () => import("@/components/chat/StickerPicker").then((module) => module.StickerPicker),
  closes,
);

export const GifMaker = lazyPart(
  () => import("@/components/chat/GifMaker").then((module) => module.GifMaker),
  closes,
);

export const PollDialog = lazyPart(
  () => import("@/components/chat/PollDialog").then((module) => module.PollDialog),
  closes,
);

export const LocationDialog = lazyPart(
  () => import("@/components/chat/LocationDialog").then((module) => module.LocationDialog),
  closes,
);

export const ScheduleDialog = lazyPart(
  () => import("@/components/chat/ScheduleDialog").then((module) => module.ScheduleDialog),
  closes,
);

export const ProfileSettingsDialog = lazyPart(
  () => import("@/components/profile/ProfileSettingsDialog").then((module) => module.ProfileSettingsDialog),
  closes,
);

export const StatusDialog = lazyPart(
  () => import("@/components/profile/StatusDialog").then((module) => module.StatusDialog),
  closes,
);

export const FoldersDialog = lazyPart(
  () => import("@/components/organize/FoldersDialog").then((module) => module.FoldersDialog),
  closes,
);

export const MessageListDialog = lazyPart(
  () => import("@/components/organize/MessageListDialog").then((module) => module.MessageListDialog),
  closes,
);

export const CompanionIntroDialog = lazyPart(
  () => import("@/components/companion/CompanionIntroDialog").then((module) => module.CompanionIntroDialog),
  closes,
);

export const ReportDialog = lazyPart(
  () => import("@/components/moderation/ReportDialog").then((module) => module.ReportDialog),
  closes,
);

/** Measures how fast the app is; shows nothing. */
export const PerformanceReporter = lazyPart(
  () => import("./PerformanceReporter").then((module) => module.PerformanceReporter),
  { quiet: true },
);

/** Most urgent first: a call must ring at once. */
const CALLS = [CallOverlay, GroupCallOverlay];
const OTHERS = [
  FeedView,
  StoryViewer,
  LiveViewerScreen,
  ImageViewer,
  NewConversationDialog,
  CompanionIntroDialog,
  NotificationsDialog,
  FriendsDialog,
  StickerPicker,
  GifMaker,
  ProfileSettingsDialog,
  CreateStoryDialog,
  LiveHostScreen,
  ForwardDialog,
  LocationDialog,
  PollDialog,
  ScheduleDialog,
  StatusDialog,
  FoldersDialog,
  MessageListDialog,
  ReportDialog,
];

/** Resolves when the browser has nothing better to do (Safari: soon). */
const whenIdle = () =>
  new Promise<void>((resolve) => {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(() => resolve(), { timeout: 3000 });
    } else {
      window.setTimeout(resolve, 200);
    }
  });

/**
 * Download the parts in the background, one at a time. With
 * "data saver" on, only the call screens. Returns a stop function.
 */
export function preloadParts(): () => void {
  let stopped = false;
  const saveData = Boolean((navigator as { connection?: { saveData?: boolean } }).connection?.saveData);

  void (async () => {
    for (const part of saveData ? CALLS : [...CALLS, ...OTHERS]) {
      await whenIdle();
      if (stopped) return;
      await part.preload();
    }
  })();

  return () => {
    stopped = true;
  };
}
