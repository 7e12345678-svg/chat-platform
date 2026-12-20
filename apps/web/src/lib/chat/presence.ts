import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { RealtimeChannel } from "@supabase/supabase-js";

import { getOnlineUserIds } from "@/lib/chat/presence-state";

/**
 * Who is signed in on this browser, from its own session: no
 * request. Only for the screen; the API checks every call itself.
 */
export async function getCurrentUserId(): Promise<string | null> {
  const {
    data: { session },
  } = await createSupabaseBrowserClient().auth.getSession();

  return session?.user.id ?? null;
}

export const ONLINE_USERS_CHANNEL = "presence:online-users";

/**
 * ============================================================
 * SUBSCRIBE TO ONLINE USERS
 *
 * One app-wide presence channel: every open tab tracks its
 * user (presence key = user id), and every tab learns who is
 * online, in any conversation. Several tabs of the same user
 * count once.
 * ============================================================
 */
export function subscribeToOnlineUsers(
  userId: string,
  onChange: (onlineUserIds: string[]) => void,
): RealtimeChannel {
  const supabase = createSupabaseBrowserClient();

  // A previous subscription (e.g. React StrictMode remount)
  // would otherwise make channel() return a closed channel.
  const existing = supabase
    .getChannels()
    .find(
      (item: RealtimeChannel) =>
        item.topic === `realtime:${ONLINE_USERS_CHANNEL}`,
    );

  if (existing) {
    void supabase.removeChannel(existing);
  }

  const channel = supabase.channel(ONLINE_USERS_CHANNEL, {
    config: {
      presence: {
        key: userId,
      },
    },
  });

  channel.on("presence", { event: "sync" }, () => {
    onChange(getOnlineUserIds(channel.presenceState()));
  });

  channel.subscribe((status: string) => {
    if (status === "SUBSCRIBED") {
      void channel.track({
        userId,
        onlineAt: new Date().toISOString(),
      });
    }
  });

  return channel;
}
