"use client";

import { useSyncExternalStore } from "react";

import { createLocalStore } from "@/lib/chat/local-store";

/* ============================================================
 * VOICE MESSAGE SPEED: one for all of them, kept in this browser
 * ============================================================ */

const VOICE_SPEEDS = [1, 1.5, 2];

const store = createLocalStore("chat:voice-speed");

function readVoiceSpeed(): number {
  const saved = Number(store.get());
  return VOICE_SPEEDS.includes(saved) ? saved : 1;
}

/** 1 → 1.5 → 2 → 1 */
export function cycleVoiceSpeed(): void {
  const next = VOICE_SPEEDS[(VOICE_SPEEDS.indexOf(readVoiceSpeed()) + 1) % VOICE_SPEEDS.length];
  store.set(String(next));
}

export function useVoiceSpeed(): number {
  return useSyncExternalStore(store.subscribe, readVoiceSpeed, () => 1);
}
