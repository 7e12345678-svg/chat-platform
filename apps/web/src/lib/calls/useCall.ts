"use client";

import { useEffect, useRef, useState } from "react";

import { subscribeToCallSignals } from "@/lib/chat/realtime";

import {
  CallController,
  IDLE_CALL,
  type CallSnapshot,
  type CallSummary,
  type OutgoingSignal,
} from "./call-controller";
import {
  GroupCallController,
  IDLE_GROUP_CALL,
  type GroupCallApi,
  type GroupCallSnapshot,
} from "./group-call-controller";
import { loadIceServers } from "./ice-config";
import { createSignalInbox, loadRingingSignals } from "./signal-inbox";

const SIGNAL_URL = "/api/calls/signal";

async function postJson(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: unknown; message: string | null }> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => null);

    return {
      ok: response.ok && Boolean(result?.success),
      status: response.status,
      data: result?.data ?? null,
      message: result?.message ?? null,
    };
  } catch {
    return { ok: false, status: 0, data: null, message: "Network error. Please try again." };
  }
}

async function postSignal(signal: OutgoingSignal): Promise<string | null> {
  const result = await postJson(SIGNAL_URL, signal);
  return result.ok ? null : result.message || "Call signal failed";
}

const groupApi: GroupCallApi = {
  join: async (callId) => {
    const result = await postJson(`/api/calls/group/${encodeURIComponent(callId)}`, { action: "join" });

    return result.ok
      ? { ok: true, otherIds: ((result.data as { otherIds?: string[] })?.otherIds ?? []) }
      : { ok: false, message: result.message || "Could not join the call." };
  },
  heartbeat: async (callId) => {
    const result = await postJson(`/api/calls/group/${encodeURIComponent(callId)}`, { action: "heartbeat" });
    // 404/410: the call is gone. Network errors: keep going.
    return result.ok || (result.status !== 404 && result.status !== 410);
  },
  leave: async (callId) => {
    await postJson(`/api/calls/group/${encodeURIComponent(callId)}`, { action: "leave" });
  },
};

/** 1:1 call history: the caller writes it when the call is over. */
function logCall(summary: CallSummary, onLogged?: (conversationId: string, message: unknown) => void) {
  if (!summary.outgoing) {
    return;
  }

  const status = summary.connectedAt
    ? "ended"
    : summary.reason === "Declined"
      ? "declined"
      : "missed";

  void postJson("/api/calls/log", {
    conversationId: summary.conversationId,
    callId: summary.callId,
    video: summary.video,
    status,
    ...(summary.connectedAt ? { durationMs: Math.max(0, summary.endedAt - summary.connectedAt) } : {}),
  }).then((result) => {
    if (result.ok && result.data) {
      onLogged?.(summary.conversationId, result.data);
    }
  });
}

function beacon(url: string, body: unknown) {
  navigator.sendBeacon(url, new Blob([JSON.stringify(body)], { type: "application/json" }));
}

/**
 * 1:1 and group calls for the signed-in user, fed by Realtime
 * call signals (group signals carry payload.group).
 */
export function useCall(
  userId: string | null,
  options: { onCallLogged?: (conversationId: string, message: unknown) => void } = {},
) {
  const [call, setCall] = useState<CallSnapshot>(IDLE_CALL);
  const [groupCall, setGroupCall] = useState<GroupCallSnapshot>(IDLE_GROUP_CALL);
  const controllerRef = useRef<CallController | null>(null);
  const groupRef = useRef<GroupCallController | null>(null);
  const onLoggedRef = useRef(options.onCallLogged);

  useEffect(() => {
    onLoggedRef.current = options.onCallLogged;
  });

  useEffect(() => {
    if (!userId) {
      return;
    }

    // Ready before the first call: TURN relays get calls through strict networks.
    void loadIceServers();

    const controller = new CallController({
      userId,
      sendSignal: postSignal,
      loadIceServers,
      onChange: setCall,
      isBusyElsewhere: () => Boolean(groupRef.current?.busy),
      onCallEnded: (summary) => logCall(summary, onLoggedRef.current),
    });

    const group = new GroupCallController({
      userId,
      sendSignal: postSignal,
      loadIceServers,
      api: groupApi,
      onChange: setGroupCall,
      isBusyElsewhere: () => {
        const phase = controller.getSnapshot().phase;
        return phase !== "idle" && phase !== "ended";
      },
    });

    controllerRef.current = controller;
    groupRef.current = group;

    const inbox = createSignalInbox(userId, (signal) => {
      const isGroup = Boolean((signal.payload as { group?: unknown } | null)?.group);

      if (isGroup) {
        void group.handleSignal(signal);
      } else {
        void controller.handleSignal(signal);
      }
    });

    // Opened from a notification, or back after the phone was locked:
    // somebody may be calling already.
    const catchUp = () => {
      if (!document.hidden) {
        void loadRingingSignals().then(inbox.replay);
      }
    };

    const channel = subscribeToCallSignals(userId, inbox.receive, catchUp);
    document.addEventListener("visibilitychange", catchUp);

    // Closing the tab mid-call: tell the others.
    const handlePageHide = () => {
      controller.endForUnload((signal) => beacon(SIGNAL_URL, signal));
      group.leaveForUnload(beacon);
    };

    window.addEventListener("pagehide", handlePageHide);

    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("visibilitychange", catchUp);
      channel.unsubscribe();
      controller.dispose();
      group.dispose();
      controllerRef.current = null;
      groupRef.current = null;
      setCall(IDLE_CALL);
      setGroupCall(IDLE_GROUP_CALL);
    };
  }, [userId]);

  return {
    call,
    groupCall,
    /** Resolves with an error message, or null. */
    startCall: (conversationId: string, peerId: string, video: boolean) =>
      controllerRef.current?.start(conversationId, peerId, video) ??
      Promise.resolve("Calls are not ready yet. Try again in a moment."),
    acceptCall: () => controllerRef.current?.accept() ?? Promise.resolve(null),
    declineCall: () => controllerRef.current?.decline(),
    hangUp: () => controllerRef.current?.hangUp(),
    toggleMute: () => controllerRef.current?.toggleMute(),
    toggleCamera: () => controllerRef.current?.toggleCamera(),
    toggleScreenShare: () => controllerRef.current?.toggleScreenShare() ?? Promise.resolve(null),

    /** Start the group's call (or join the running one). */
    startGroupCall: async (conversationId: string, video: boolean): Promise<string | null> => {
      const result = await postJson("/api/calls/group", { conversationId, video });

      if (!result.ok) {
        return result.message || "Could not start the call.";
      }

      const started = (result.data as { call: { id: string; video: boolean } }).call;
      return (
        groupRef.current?.join(started.id, conversationId, started.video) ??
        "Calls are not ready yet. Try again in a moment."
      );
    },
    joinGroupCall: (callId: string, conversationId: string, video: boolean) =>
      groupRef.current?.join(callId, conversationId, video) ??
      Promise.resolve("Calls are not ready yet. Try again in a moment."),
    leaveGroupCall: () => groupRef.current?.leave(),
    toggleGroupMute: () => groupRef.current?.toggleMute(),
    toggleGroupCamera: () => groupRef.current?.toggleCamera(),
    toggleGroupScreenShare: () => groupRef.current?.toggleScreenShare() ?? Promise.resolve(null),
  };
}
