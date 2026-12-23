import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";

import { authorizeAndSubscribe } from "@/lib/chat/realtime";
import type { ApiLiveComment } from "@/lib/live/shared";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/* ============================================================
 * A live's comments, hearts and "ended" notice, as they happen.
 *
 * The database only lets the host and viewers the server let in
 * read these rows, so Realtime brings them to nobody else.
 * ============================================================ */

interface LiveCommentRow {
  id: string;
  live_id: string;
  user_id: string;
  author_name: string | null;
  kind: ApiLiveComment["kind"];
  text: string | null;
  created_at: string;
}

export function subscribeToLiveComments(
  liveId: string,
  onComment: (comment: ApiLiveComment) => void,
): { unsubscribe(): void } {
  const supabase = createSupabaseBrowserClient();

  const channel = supabase.channel(`live-comments:${liveId}:${crypto.randomUUID()}`).on(
    "postgres_changes",
    { event: "INSERT", schema: "public", table: "live_comments", filter: `live_id=eq.${liveId}` },
    (payload: RealtimePostgresChangesPayload<LiveCommentRow>) => {
      const row = payload.new as LiveCommentRow;
      onComment({
        id: row.id,
        liveId: row.live_id,
        userId: row.user_id,
        authorName: row.author_name,
        kind: row.kind,
        text: row.text,
        createdAt: row.created_at,
      });
    },
  );

  void authorizeAndSubscribe(supabase, channel, (status, error) => {
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "NO_SESSION") {
      console.warn("[live] comments channel:", status, error ?? "");
    }
  });

  return { unsubscribe: () => void channel.unsubscribe() };
}
