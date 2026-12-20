import type { SupabaseClient } from "@supabase/supabase-js";

import { callPreview, readCallInfo, type CallInfo } from "./call-info";

/* ============================================================
 * GROUP CALLS (server)
 *
 * Mesh WebRTC: every participant connects to every other one,
 * so a call holds at most 8 people. Who is "in" the call is
 * tracked in group_call_participants with a heartbeat; people
 * whose browser stops sending it drop out after LIVE_WINDOW_MS.
 * The call ends when nobody is left.
 * ============================================================ */

export const MAX_GROUP_CALL_PARTICIPANTS = 8;
export const LIVE_WINDOW_MS = 45_000;
/** A new call with nobody in it yet is kept this long. */
const STARTUP_GRACE_MS = 60_000;

export interface GroupCallRow {
  id: string;
  conversation_id: string;
  started_by: string | null;
  video: boolean;
  message_id: string | null;
  started_at: string;
  ended_at: string | null;
}

export interface ApiGroupCall {
  id: string;
  conversationId: string;
  video: boolean;
  startedBy: string | null;
  startedAt: string;
  /** People in the call right now. */
  participantIds: string[];
}

const CALL_SELECT = "id, conversation_id, started_by, video, message_id, started_at, ended_at";

function liveSince(now = Date.now()) {
  return new Date(now - LIVE_WINDOW_MS).toISOString();
}

export async function getLiveParticipantIds(supabase: SupabaseClient, callId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("group_call_participants")
    .select("user_id")
    .eq("call_id", callId)
    .is("left_at", null)
    .gt("last_seen_at", liveSince());

  if (error) {
    throw new Error(`Failed to load call participants: ${error.message}`);
  }

  return ((data ?? []) as { user_id: string }[]).map((row) => row.user_id);
}

export function toApiGroupCall(row: GroupCallRow, participantIds: string[]): ApiGroupCall {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    video: row.video,
    startedBy: row.started_by,
    startedAt: row.started_at,
    participantIds,
  };
}

export async function loadGroupCall(supabase: SupabaseClient, callId: string): Promise<GroupCallRow | null> {
  const { data, error } = await supabase.from("group_calls").select(CALL_SELECT).eq("id", callId).maybeSingle();

  if (error) {
    throw new Error(`Failed to load call: ${error.message}`);
  }

  return (data as GroupCallRow | null) ?? null;
}

/** Mark the call ended and update its chat message. Idempotent. */
export async function endGroupCall(supabase: SupabaseClient, call: GroupCallRow) {
  const endedAt = new Date().toISOString();

  const { data: updated, error } = await supabase
    .from("group_calls")
    .update({ ended_at: endedAt })
    .eq("id", call.id)
    .is("ended_at", null)
    .select("id");

  if (error) {
    throw new Error(`Failed to end call: ${error.message}`);
  }

  // Someone else ended it first.
  if (!updated || (updated as unknown[]).length === 0 || !call.message_id) {
    return;
  }

  const { data: everyone } = await supabase
    .from("group_call_participants")
    .select("user_id, joined_at, last_seen_at, left_at")
    .eq("call_id", call.id);

  const rows = (everyone ?? []) as { joined_at: string; last_seen_at: string; left_at: string | null }[];

  // Talk time: first join → last activity.
  const firstJoin = Math.min(...rows.map((row) => Date.parse(row.joined_at)));
  const lastSeen = Math.max(...rows.map((row) => Date.parse(row.left_at ?? row.last_seen_at)));
  const durationMs = rows.length > 1 && Number.isFinite(firstJoin) ? Math.max(0, lastSeen - firstJoin) : 0;

  const info: CallInfo = {
    callId: call.id,
    video: call.video,
    group: true,
    status: rows.length > 1 ? "ended" : "missed",
    durationMs,
    participantCount: rows.length,
  };

  await supabase
    .from("messages")
    .update({ call_info: info, content: callPreview(info), updated_at: endedAt })
    .eq("id", call.message_id);
}

/**
 * The running call of a conversation, or null. Calls nobody is
 * in anymore are ended on the way.
 */
export async function getActiveGroupCall(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<ApiGroupCall | null> {
  const { data, error } = await supabase
    .from("group_calls")
    .select(CALL_SELECT)
    .eq("conversation_id", conversationId)
    .is("ended_at", null)
    .order("started_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to load calls: ${error.message}`);
  }

  let active: ApiGroupCall | null = null;

  for (const row of (data ?? []) as GroupCallRow[]) {
    const participantIds = await getLiveParticipantIds(supabase, row.id);
    const young = Date.now() - Date.parse(row.started_at) < STARTUP_GRACE_MS;

    if (!active && (participantIds.length > 0 || young)) {
      active = toApiGroupCall(row, participantIds);
    } else if (participantIds.length === 0 && !young) {
      await endGroupCall(supabase, row);
    }
  }

  return active;
}

/** Create a call and its "group call" chat message. */
export async function startGroupCall(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
  video: boolean,
): Promise<ApiGroupCall> {
  const { data, error } = await supabase
    .from("group_calls")
    .insert({ conversation_id: conversationId, started_by: userId, video })
    .select(CALL_SELECT)
    .single();

  if (error || !data) {
    throw new Error(`Failed to start call: ${error?.message}`);
  }

  const call = data as GroupCallRow;
  const info: CallInfo = { callId: call.id, video, group: true, status: "ongoing" };

  const { data: message, error: messageError } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      sender_id: userId,
      content: callPreview(info),
      call_info: info,
      status: "sent",
    })
    .select("id")
    .single();

  if (messageError) {
    console.error("Failed to save group call message:", messageError);
  } else if (message) {
    await supabase.from("group_calls").update({ message_id: (message as { id: string }).id }).eq("id", call.id);
  }

  return toApiGroupCall(call, []);
}

/* ---------------- participants ---------------- */

export async function joinGroupCall(
  supabase: SupabaseClient,
  call: GroupCallRow,
  userId: string,
): Promise<{ ok: true; otherIds: string[] } | { ok: false; status: number; message: string }> {
  const live = await getLiveParticipantIds(supabase, call.id);
  const others = live.filter((id) => id !== userId);

  if (others.length >= MAX_GROUP_CALL_PARTICIPANTS) {
    return { ok: false, status: 409, message: `Group calls are limited to ${MAX_GROUP_CALL_PARTICIPANTS} people` };
  }

  const now = new Date().toISOString();

  const { error } = await supabase
    .from("group_call_participants")
    .upsert(
      { call_id: call.id, user_id: userId, joined_at: now, last_seen_at: now, left_at: null },
      { onConflict: "call_id,user_id" },
    );

  if (error) {
    throw new Error(`Failed to join call: ${error.message}`);
  }

  return { ok: true, otherIds: others };
}

export async function heartbeatGroupCall(supabase: SupabaseClient, callId: string, userId: string) {
  await supabase
    .from("group_call_participants")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("call_id", callId)
    .eq("user_id", userId)
    .is("left_at", null);
}

/** Leave; ends the call when nobody is left. */
export async function leaveGroupCall(supabase: SupabaseClient, call: GroupCallRow, userId: string) {
  await supabase
    .from("group_call_participants")
    .update({ left_at: new Date().toISOString() })
    .eq("call_id", call.id)
    .eq("user_id", userId)
    .is("left_at", null);

  if ((await getLiveParticipantIds(supabase, call.id)).length === 0) {
    await endGroupCall(supabase, call);
  }
}

/** Status of a call message, for tests and the API. */
export function isOngoing(info: unknown): boolean {
  return readCallInfo(info)?.status === "ongoing";
}
