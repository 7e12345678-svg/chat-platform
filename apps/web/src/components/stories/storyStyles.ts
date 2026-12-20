import type { StoryBackground } from "@/lib/stories";

/** Text-story backgrounds (keys are stored in the database). */
export const STORY_BACKGROUND_CLASSES: Record<StoryBackground, string> = {
  indigo: "bg-gradient-to-br from-indigo-500 to-violet-700",
  sunset: "bg-gradient-to-br from-orange-400 to-pink-600",
  ocean: "bg-gradient-to-br from-cyan-500 to-blue-700",
  forest: "bg-gradient-to-br from-emerald-500 to-teal-800",
  berry: "bg-gradient-to-br from-fuchsia-500 to-rose-700",
  night: "bg-gradient-to-br from-slate-700 to-black",
};

/** "5m", "3h" */
export function formatStoryAge(createdAt: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 60_000));

  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h`;
}
