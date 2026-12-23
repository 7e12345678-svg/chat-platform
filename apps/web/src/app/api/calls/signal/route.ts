import { NextResponse } from "next/server";
import { schedulePush, sendPushToUsers } from "@/lib/push";
import { rateLimitResponse } from "@/lib/rate-limit";
import { z } from "zod";

import { requireUser } from "@/lib/auth/requireUser";
import { RING_TIMEOUT_MS } from "@/lib/calls/signal-inbox";
import { blockMessage, getBlockState } from "@/lib/chat/blocks";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/** SDP offers with video are a few KB; leave room, but cap it. */
const MAX_PAYLOAD_BYTES = 32 * 1024;

/** Signals are only needed while a call is being set up. */
const SIGNAL_TTL_MS = 60 * 60 * 1000;

const SignalSchema = z.object({
  conversationId: z.string().min(1).max(200),
  callId: z.string().refine(isUuid, "Invalid callId"),
  toUserId: z.string().refine(isUuid, "Invalid toUserId"),
  kind: z.enum(["offer", "answer", "ice", "end", "decline", "busy", "state", "leave"]),
  payload: z.unknown().optional(),
});

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

const SIGNAL_SELECT = "id, conversation_id, call_id, from_user_id, to_user_id, kind, payload, created_at";

/** Clocks and requests take a moment: a little longer than it rings. */
const RINGING_MS = RING_TIMEOUT_MS + 2_000;

/** A new 1:1 call: not a running one reconnecting, not a group's. */
function startsCall(payload: unknown): boolean {
  const { restart, group } = (payload ?? {}) as { restart?: unknown; group?: unknown };
  return !restart && !group;
}

/**
 * ============================================================
 * GET /api/calls/signal
 * ============================================================
 *
 * Is somebody calling me right now? For an app that wasn't
 * listening when the call began (opened from the notification).
 *
 * data: the signals of the newest call that still rings, oldest
 * first (its offer and ICE candidates); [] when there is none,
 * or when it was hung up, answered or declined.
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const supabase = createSupabaseAdminClient();

  const { data: offers, error } = await supabase
    .from("call_signals")
    .select(SIGNAL_SELECT)
    .eq("to_user_id", user.id)
    .eq("kind", "offer")
    .gt("created_at", new Date(Date.now() - RINGING_MS).toISOString())
    .order("created_at", { ascending: false })
    .limit(10);

  if (error) {
    console.error("Failed to look for a ringing call:", error);
    return jsonError("Failed to load call signals", 500);
  }

  const offer = ((offers ?? []) as { call_id: string; from_user_id: string; payload: unknown }[]).find((row) =>
    startsCall(row.payload),
  );

  if (!offer) {
    return NextResponse.json({ success: true, data: [] });
  }

  const [toMe, mine] = await Promise.all([
    supabase
      .from("call_signals")
      .select(SIGNAL_SELECT)
      .eq("to_user_id", user.id)
      .eq("call_id", offer.call_id)
      .order("created_at", { ascending: true })
      .limit(200),
    supabase
      .from("call_signals")
      .select("id")
      .eq("to_user_id", offer.from_user_id)
      .eq("from_user_id", user.id)
      .eq("call_id", offer.call_id)
      .in("kind", ["answer", "decline", "busy", "end"])
      .limit(1),
  ]);

  if (toMe.error || mine.error) {
    console.error("Failed to load the ringing call:", toMe.error ?? mine.error);
    return jsonError("Failed to load call signals", 500);
  }

  const signals = (toMe.data ?? []) as { kind: string }[];
  const isOver = (mine.data ?? []).length > 0 || signals.some((signal) => signal.kind === "end");

  return NextResponse.json({ success: true, data: isOver ? [] : signals });
}

/**
 * ============================================================
 * POST /api/calls/signal
 * ============================================================
 *
 * Body { conversationId, callId, toUserId, kind, payload? }
 *
 * Relays one WebRTC signalling message (offer, answer, ICE
 * candidate, end, decline, busy) to the other person in a 1:1
 * conversation. The receiver gets it through Realtime on the
 * call_signals table (RLS: only rows sent to them).
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("callSignal", user.id);

  if (limited) {
    return limited;
  }

  const parsed = SignalSchema.safeParse(
    await request.json().catch(() => null),
  );

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid signal", 400);
  }

  const { conversationId, callId, toUserId, kind, payload } = parsed.data;

  if (toUserId === user.id) {
    return jsonError("You cannot call yourself", 400);
  }

  if (JSON.stringify(payload ?? null).length > MAX_PAYLOAD_BYTES) {
    return jsonError("Signal is too large", 413);
  }

  const supabase = createSupabaseAdminClient();

  /* ----------------------------------------------------------
   * 1. Direct conversation with exactly me + the receiver.
   * ---------------------------------------------------------- */

  const [conversationResult, membersResult] = await Promise.all([
    supabase
      .from("conversations")
      .select("id, kind")
      .eq("id", conversationId)
      .maybeSingle(),
    supabase
      .from("conversation_members")
      .select("user_id")
      .eq("conversation_id", conversationId),
  ]);

  if (conversationResult.error || membersResult.error) {
    console.error(
      "Failed to load call conversation:",
      conversationResult.error ?? membersResult.error,
    );
    return jsonError("Failed to send call signal", 500);
  }

  const memberIds = ((membersResult.data ?? []) as { user_id: string }[]).map(
    (member) => member.user_id,
  );

  if (!conversationResult.data || !memberIds.includes(user.id)) {
    return jsonError("You are not a member of this conversation", 403);
  }

  if (!memberIds.includes(toUserId)) {
    return jsonError("That person is not in this conversation", 403);
  }

  const isGroup = conversationResult.data.kind === "group";

  // Group chats: only inside a running group call I joined.
  if (isGroup) {
    const [{ data: call }, { data: participant }] = await Promise.all([
      supabase
        .from("group_calls")
        .select("id")
        .eq("id", callId)
        .eq("conversation_id", conversationId)
        .is("ended_at", null)
        .maybeSingle(),
      supabase
        .from("group_call_participants")
        .select("user_id")
        .eq("call_id", callId)
        .eq("user_id", user.id)
        .maybeSingle(),
    ]);

    if (!call || !participant) {
      return jsonError("Join the call first", 403);
    }
  } else if (conversationResult.data.kind !== "direct") {
    return jsonError("Calls are only available in 1:1 and group chats", 400);
  }

  /* ----------------------------------------------------------
   * 2. Blocked either way: no new calls. Ending / declining
   *    is still allowed so nobody gets stuck ringing.
   * ---------------------------------------------------------- */

  if (kind === "offer" || kind === "answer") {
    const blocked = blockMessage(await getBlockState(supabase, user.id, toUserId));

    if (blocked) {
      return jsonError(blocked.replace("send messages", "call them"), 403);
    }
  }

  /* ----------------------------------------------------------
   * 3. Store the signal (Realtime delivers it).
   * ---------------------------------------------------------- */

  const row = {
    conversation_id: conversationId,
    call_id: callId,
    from_user_id: user.id,
    to_user_id: toUserId,
    kind,
    payload: payload ?? null,
  };
  // Answered or declined: my other devices stop ringing.
  const settles = !isGroup && (kind === "answer" || kind === "decline");

  const { error } = await supabase
    .from("call_signals")
    .insert(settles ? [row, { ...row, to_user_id: user.id, payload: null }] : row);

  if (error) {
    console.error("Failed to store call signal:", error);
    return jsonError("Failed to send call signal", 500);
  }

  // Wake the callee's phone / closed tab (1:1 only: group
  // members are told by the "group call" message). A restart
  // offer reconnects a call that is already running: no ring.
  const isRestart = Boolean((payload as { restart?: unknown } | null)?.restart);

  if (kind === "offer" && !isGroup && !isRestart) {
    const video = Boolean((payload as { video?: unknown } | null)?.video);

    schedulePush(async () => {
      const { data: caller } = await supabase
        .from("profiles")
        .select("display_name, username")
        .eq("id", user.id)
        .maybeSingle();

      await sendPushToUsers(supabase, [toUserId], {
        title: video ? "📹 Incoming video call" : "📞 Incoming call",
        body: `${caller?.display_name || caller?.username || "Someone"} is calling you`,
        tag: `call-${callId}`,
        url: `/?c=${encodeURIComponent(conversationId)}`,
        conversationId,
        kind: "call",
      });
    });
  }

  // Housekeeping: drop old signals when a call starts.
  if (kind === "offer") {
    const { error: cleanupError } = await supabase
      .from("call_signals")
      .delete()
      .lt("created_at", new Date(Date.now() - SIGNAL_TTL_MS).toISOString());

    if (cleanupError) {
      console.error("Failed to clean up old call signals:", cleanupError);
    }
  }

  return NextResponse.json({ success: true });
}
