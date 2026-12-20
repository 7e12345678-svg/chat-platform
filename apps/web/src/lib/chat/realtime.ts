import { createSupabaseBrowserClient } from "@/lib/supabase/client";

import type {
  RealtimePostgresChangesPayload,
  REALTIME_SUBSCRIBE_STATES,
} from "@supabase/supabase-js";

interface MessageRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string | null;
  image_url: string | null;
  status: "sent" | "delivered" | "read";
  created_at: string;
}

interface MessageReactionRow {
  id: string;
  message_id: string;
  user_id: string;
  emoji: string;
  created_at: string;
}

type RealtimeMessage = Record<string, unknown>;

/**
 * ============================================================
 * SUBSCRIBE TO MESSAGES
 *
 * Subscribe to INSERT + UPDATE events
 * for one conversation.
 * ============================================================
 */
export function subscribeToMessages(
  conversationId: string,
  onMessage: (message: RealtimeMessage) => void,
) {
  const supabase =
    createSupabaseBrowserClient();

  const channelName =
    `messages:${conversationId}:${crypto.randomUUID()}`;

  const channel = supabase
    .channel(channelName)

    /* ======================================================
     * INSERT
     * ====================================================== */
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "messages",
        filter:
          `conversation_id=eq.${conversationId}`,
      },
      (
        payload: RealtimePostgresChangesPayload<MessageRow>,
      ) => {
        console.log(
          "[Realtime INSERT]",
          payload.new,
        );

        onMessage(
          payload.new as RealtimeMessage,
        );
      },
    )

    /* ======================================================
     * UPDATE
     * ====================================================== */
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "messages",
        filter:
          `conversation_id=eq.${conversationId}`,
      },
      (
        payload: RealtimePostgresChangesPayload<MessageRow>,
      ) => {
        console.log(
          "[Realtime UPDATE]",
          payload.new,
        );

        onMessage(
          payload.new as RealtimeMessage,
        );
      },
    );

  /* ========================================================
   * AUTHENTICATE REALTIME BEFORE SUBSCRIBE
   * ======================================================== */

  const connectRealtime = async () => {
    const {
      data: { session },
      error,
    } = await supabase.auth.getSession();

    if (error) {
      console.error(
        "[Realtime AUTH] getSession failed:",
        error,
      );

      return;
    }

    console.log(
      "[Realtime AUTH]",
      {
        userId: session?.user?.id,
        hasAccessToken:
          Boolean(session?.access_token),
      },
    );

    if (!session?.access_token) {
      console.error(
        "[Realtime AUTH] No access token",
      );

      return;
    }

    /*
     * Force the current logged-in user's JWT
     * into Realtime before subscribing.
     */
    await supabase.realtime.setAuth(
      session.access_token,
    );

    channel.subscribe(
      (
        status: REALTIME_SUBSCRIBE_STATES,
      ) => {
        console.log(
          `[Realtime] message:${conversationId}`,
          status,
        );
      },
    );
  };

  void connectRealtime();

  return channel;
}

/**
 * ============================================================
 * SUBSCRIBE TO MESSAGE REACTIONS
 *
 * Watches INSERT + DELETE events for message_reactions.
 *
 * ChatArea receives the affected messageId and can reload
 * the reaction summary.
 * ============================================================
 */
export function subscribeToReactions(
  onReaction: (messageId?: string) => void,
) {
  const supabase =
    createSupabaseBrowserClient();

  const channelName =
    `message-reactions:${crypto.randomUUID()}`;

  const channel = supabase
    .channel(channelName)

    /* ======================================================
     * INSERT
     * ====================================================== */
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "message_reactions",
      },
      (
        payload: RealtimePostgresChangesPayload<MessageReactionRow>,
      ) => {
        const reaction =
          payload.new as MessageReactionRow;

        console.log(
          "[Realtime REACTION INSERT]",
          reaction,
        );

        onReaction(
          reaction.message_id,
        );
      },
    )

    /* ======================================================
     * DELETE
     * ====================================================== */
    .on(
      "postgres_changes",
      {
        event: "DELETE",
        schema: "public",
        table: "message_reactions",
      },
      (
        payload: RealtimePostgresChangesPayload<MessageReactionRow>,
      ) => {
        const reaction =
          payload.old as Partial<MessageReactionRow>;

        console.log(
          "[Realtime REACTION DELETE]",
          reaction,
        );

        onReaction(
          typeof reaction.message_id === "string"
            ? reaction.message_id
            : undefined,
        );
      },
    );

  /* ========================================================
   * AUTHENTICATE REALTIME BEFORE SUBSCRIBE
   * ======================================================== */

  const connectRealtime = async () => {
    const {
      data: { session },
      error,
    } = await supabase.auth.getSession();

    if (error) {
      console.error(
        "[Realtime REACTION AUTH] getSession failed:",
        error,
      );

      return;
    }

    console.log(
      "[Realtime REACTION AUTH]",
      {
        userId: session?.user?.id,
        hasAccessToken:
          Boolean(session?.access_token),
      },
    );

    if (!session?.access_token) {
      console.error(
        "[Realtime REACTION AUTH] No access token",
      );

      return;
    }

    await supabase.realtime.setAuth(
      session.access_token,
    );

    channel.subscribe(
      (
        status: REALTIME_SUBSCRIBE_STATES,
      ) => {
        console.log(
          "[Realtime] message_reactions",
          status,
        );
      },
    );
  };

  void connectRealtime();

  return channel;
}
/**
 * ============================================================
 * SUBSCRIBE TO INBOX
 *
 * Watches new messages in EVERY conversation the user can read.
 * There is no filter: Supabase Realtime applies the messages RLS
 * policy (members only), so each user receives only messages from
 * their own conversations, including brand-new direct chats that
 * someone else just started with them.
 * ============================================================
 */
export function subscribeToInbox(
  onMessage: (message: RealtimeMessage) => void,
) {
  const supabase =
    createSupabaseBrowserClient();

  const channel = supabase
    .channel(`inbox:${crypto.randomUUID()}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "messages",
      },
      (
        payload: RealtimePostgresChangesPayload<MessageRow>,
      ) => {
        onMessage(
          payload.new as RealtimeMessage,
        );
      },
    );

  const connectRealtime = async () => {
    const {
      data: { session },
      error,
    } = await supabase.auth.getSession();

    if (error || !session?.access_token) {
      console.error(
        "[Realtime INBOX AUTH] No session",
        error,
      );

      return;
    }

    await supabase.realtime.setAuth(
      session.access_token,
    );

    channel.subscribe();
  };

  void connectRealtime();

  return channel;
}

interface MembershipRow {
  conversation_id: string;
  user_id: string;
  role?: string;
}

/**
 * ============================================================
 * SUBSCRIBE TO MEMBERSHIP CHANGES
 *
 * New rows in conversation_members for conversations the user
 * can see (RLS): someone added me to a group, or added people
 * to a group I am in. Kept on its own channel so a missing
 * realtime setup for this table cannot break message events.
 * ============================================================
 */
export function subscribeToMembershipChanges(
  onMemberAdded: (member: MembershipRow) => void,
) {
  const supabase =
    createSupabaseBrowserClient();

  const channel = supabase
    .channel(`memberships:${crypto.randomUUID()}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "conversation_members",
      },
      (
        payload: RealtimePostgresChangesPayload<MembershipRow>,
      ) => {
        onMemberAdded(payload.new as MembershipRow);
      },
    );

  const connectRealtime = async () => {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.access_token) {
      return;
    }

    await supabase.realtime.setAuth(
      session.access_token,
    );

    channel.subscribe();
  };

  void connectRealtime();

  return channel;
}

/* ============================================================
 * FRIEND REQUESTS
 *
 * RLS only lets me see requests I sent or received, so any
 * INSERT/UPDATE that arrives concerns me. DELETE events carry
 * only the id (RLS can't check them), so the page simply
 * reloads its friends list.
 * ============================================================ */

export interface FriendRequestChange {
  eventType: "INSERT" | "UPDATE" | "DELETE";
  requesterId?: string;
  addresseeId?: string;
  status?: string;
}

export function subscribeToFriendRequests(
  onChange: (change: FriendRequestChange) => void,
) {
  const supabase = createSupabaseBrowserClient();

  const channel = supabase
    .channel(`friend-requests:${crypto.randomUUID()}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "friend_requests" },
      (
        payload: RealtimePostgresChangesPayload<{
          requester_id: string;
          addressee_id: string;
          status: string;
        }>,
      ) => {
        const row = (payload.new ?? {}) as Partial<{
          requester_id: string;
          addressee_id: string;
          status: string;
        }>;

        onChange({
          eventType: payload.eventType,
          requesterId: row.requester_id,
          addresseeId: row.addressee_id,
          status: row.status,
        });
      },
    );

  void authorizeAndSubscribe(supabase, channel);

  return channel;
}

/* ============================================================
 * CALL SIGNALS (WebRTC offer / answer / ICE / end)
 * ============================================================ */

export interface CallSignalRow {
  id: string;
  conversation_id: string;
  call_id: string;
  from_user_id: string;
  to_user_id: string;
  kind: "offer" | "answer" | "ice" | "end" | "decline" | "busy";
  payload: unknown;
  created_at: string;
}

export function subscribeToCallSignals(
  userId: string,
  onSignal: (signal: CallSignalRow) => void,
) {
  const supabase = createSupabaseBrowserClient();

  const channel = supabase
    .channel(`call-signals:${crypto.randomUUID()}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "call_signals",
        filter: `to_user_id=eq.${userId}`,
      },
      (payload: RealtimePostgresChangesPayload<CallSignalRow>) => {
        onSignal(payload.new as CallSignalRow);
      },
    );

  void authorizeAndSubscribe(supabase, channel);

  return channel;
}

async function authorizeAndSubscribe(
  supabase: ReturnType<typeof createSupabaseBrowserClient>,
  channel: ReturnType<ReturnType<typeof createSupabaseBrowserClient>["channel"]>,
) {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    return;
  }

  await supabase.realtime.setAuth(session.access_token);

  channel.subscribe();
}

/* ============================================================
 * READ POSITIONS IN ONE CONVERSATION ("Seen by")
 *
 * conversation_members UPDATE events: last_read_at moves when
 * a member opens / reads the chat. RLS lets members see each
 * other's rows.
 * ============================================================ */

export interface MemberReadRow {
  conversation_id: string;
  user_id: string;
  last_read_at: string | null;
}

export function subscribeToMemberReads(
  conversationId: string,
  onRead: (row: MemberReadRow) => void,
) {
  const supabase = createSupabaseBrowserClient();

  const channel = supabase
    .channel(`member-reads:${conversationId}:${crypto.randomUUID()}`)
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "conversation_members",
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload: RealtimePostgresChangesPayload<MemberReadRow>) => {
        onRead(payload.new as MemberReadRow);
      },
    );

  void authorizeAndSubscribe(supabase, channel);

  return channel;
}
