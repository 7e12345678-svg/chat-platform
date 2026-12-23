import { vi } from "vitest";

import { IDLE_LIVE_HOST, type LiveHostController, type LiveHostSnapshot } from "@/lib/live/host-controller";
import type { ApiLive, ApiLiveComment } from "@/lib/live/shared";
import { JOINING_LIVE, type LiveViewerController, type LiveViewerSnapshot } from "@/lib/live/viewer-controller";

/* Fake live controllers for the screen tests: `emit` changes the snapshot. */

function store<T>(initial: T) {
  let snapshot = initial;
  const listeners = new Set<(value: T) => void>();

  return {
    get current() {
      return snapshot;
    },
    subscribe(listener: (value: T) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(patch: Partial<T>) {
      snapshot = { ...snapshot, ...patch };
      listeners.forEach((listener) => listener(snapshot));
    },
  };
}

export const TEST_LIVE: ApiLive = {
  id: "live-1",
  host: { id: "host", username: "dara", displayName: "Dara", avatarUrl: null },
  title: "Morning walk",
  status: "live",
  startedAt: new Date().toISOString(),
  endedAt: null,
  viewerCount: 0,
};

export const testComment = (id: string, text: string | null, kind: ApiLiveComment["kind"] = "comment"): ApiLiveComment => ({
  id,
  liveId: "live-1",
  userId: `user-${id}`,
  authorName: "Sok",
  kind,
  text,
  createdAt: new Date().toISOString(),
});

export function fakeHostController(initial: Partial<LiveHostSnapshot> = {}) {
  const fake = {
    ...store<LiveHostSnapshot>({ ...IDLE_LIVE_HOST, ...initial }),
    openPreview: vi.fn(async () => {}),
    goLive: vi.fn<(title: string) => Promise<string | null>>(async () => null),
    switchCamera: vi.fn(async () => {}),
    setMuted: vi.fn(),
    setCameraOff: vi.fn(),
    end: vi.fn(async () => {}),
    dispose: vi.fn(),
  };
  return Object.assign(fake, { asController: () => fake as unknown as LiveHostController });
}

export function fakeViewerController(initial: Partial<LiveViewerSnapshot> = {}) {
  const fake = {
    ...store<LiveViewerSnapshot>({ ...JOINING_LIVE, ...initial }),
    join: vi.fn<(liveId: string) => Promise<string | null>>(async () => null),
    sendComment: vi.fn<(text: string) => Promise<string | null>>(async () => null),
    sendHeart: vi.fn(async () => {}),
    leave: vi.fn(),
  };
  return Object.assign(fake, { asController: () => fake as unknown as LiveViewerController });
}
