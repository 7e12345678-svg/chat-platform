/* ============================================================
 * CALL HISTORY (messages.call_info)
 *
 * A call leaves one message in the chat:
 * - 1:1: written by the caller when the call is over
 * - group: written when the call starts ("ongoing", with a Join
 *   button) and updated when the last person leaves ("ended")
 * ============================================================ */

export type CallStatus = "ongoing" | "ended" | "missed" | "declined" | "cancelled";

export interface CallInfo {
  callId: string;
  video: boolean;
  group: boolean;
  status: CallStatus;
  /** Talk time (ended calls). */
  durationMs?: number;
  /** Group calls: how many people joined. */
  participantCount?: number;
}

export function readCallInfo(value: unknown): CallInfo | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const info = value as Record<string, unknown>;

  if (typeof info.callId !== "string" || typeof info.status !== "string") {
    return null;
  }

  return {
    callId: info.callId,
    video: Boolean(info.video),
    group: Boolean(info.group),
    status: (["ongoing", "ended", "missed", "declined", "cancelled"].includes(info.status)
      ? info.status
      : "ended") as CallStatus,
    ...(typeof info.durationMs === "number" ? { durationMs: info.durationMs } : {}),
    ...(typeof info.participantCount === "number" ? { participantCount: info.participantCount } : {}),
  };
}

function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;

  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${rest}s`;
  return `${rest}s`;
}

/** "📹 Video call · 3m 20s", "📞 Missed call", … */
export function describeCall(info: CallInfo, isMine: boolean): string {
  const icon = info.video ? "📹" : "📞";
  const kind = info.group
    ? info.video
      ? "Group video call"
      : "Group call"
    : info.video
      ? "Video call"
      : "Voice call";

  switch (info.status) {
    case "ongoing":
      return `${icon} ${kind} · in progress`;
    case "missed":
      return isMine ? `${icon} ${kind} · no answer` : `${icon} Missed ${kind.toLowerCase()}`;
    case "declined":
      return `${icon} ${kind} · declined`;
    case "cancelled":
      return `${icon} ${kind} · cancelled`;
    default:
      return info.durationMs
        ? `${icon} ${kind} · ${formatDuration(info.durationMs)}`
        : `${icon} ${kind} ended`;
  }
}

/** Preview stored in messages.content (sidebar, push). */
export function callPreview(info: CallInfo): string {
  return describeCall(info, true);
}
