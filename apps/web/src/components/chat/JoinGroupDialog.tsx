"use client";

import { useEffect, useState } from "react";
import { Loader2, Users, X } from "lucide-react";

import { attempt } from "@/lib/attempt";
import { t, tn } from "@/lib/i18n";

/* ============================================================
 * JOIN A GROUP FROM AN INVITE LINK (/?join=<code>)
 *
 * Shows which group the link opens and asks before joining.
 * Already in it: opens the chat instead.
 * ============================================================ */

interface JoinGroupDialogProps {
  code: string;
  onClose: () => void;
  /** Joined, or already a member: open this chat. */
  onOpenChat: (conversationId: string) => void;
}

interface Preview {
  conversationId: string;
  name: string;
  memberCount: number;
  isMember: boolean;
}

type Answer<T> = { ok: true; data: T } | { ok: false; message: string };

const inviteApiUrl = (code: string) => `/api/invites/${encodeURIComponent(code)}`;

function failure(status: number, fallback: string): string {
  if (status === 404) return t("This invite link doesn't work anymore. Ask for a new one.");
  if (status === 409) return t("This group is full.");
  if (status === 403) return t("You can't join this group.");
  if (status === 429) return t("Too many tries. Please try again later.");
  return fallback;
}

function callInvite<T>(code: string, method: "GET" | "POST", fallback: string): Promise<Answer<T>> {
  return attempt(
    async (): Promise<Answer<T>> => {
      const response = await fetch(inviteApiUrl(code), { method, cache: "no-store" });
      const body = (await response.json().catch(() => null)) as { data?: T } | null;

      return response.ok && body?.data ? { ok: true, data: body.data } : { ok: false, message: failure(response.status, fallback) };
    },
    (): Answer<T> => ({ ok: false, message: fallback }),
  );
}

export function JoinGroupDialog({ code, onClose, onOpenChat }: JoinGroupDialogProps) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void callInvite<Preview>(code, "GET", t("Could not open the invite link")).then((answer) => {
      if (cancelled) return;
      if (answer.ok) setPreview(answer.data);
      else setError(answer.message);
    });

    return () => {
      cancelled = true;
    };
  }, [code]);

  const join = async () => {
    if (!preview) return;

    if (preview.isMember) {
      onOpenChat(preview.conversationId);
      return;
    }

    setJoining(true);
    setError(null);
    const answer = await callInvite<{ conversationId: string }>(code, "POST", t("Could not join the group"));
    setJoining(false);

    if (answer.ok) onOpenChat(answer.data.conversationId);
    else setError(answer.message);
  };

  return (
    <div
      className="fixed inset-0 z-60 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !joining) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Join group")}
        className="w-full max-w-sm space-y-4 rounded-t-2xl border border-(--border) bg-(--surface) p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-center shadow-2xl sm:rounded-2xl sm:pb-5"
      >
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={joining}
            aria-label={t("Close")}
            className="-m-2 rounded-md p-1.5 text-(--text-muted) hover:bg-(--surface-hover)"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-(--primary)/15 text-(--primary)">
          <Users aria-hidden="true" size={26} />
        </span>

        {!preview && !error && (
          <p role="status" className="flex items-center justify-center gap-2 text-sm text-(--text-secondary)">
            <Loader2 aria-hidden="true" size={16} className="animate-spin" />
            {t("Loading…")}
          </p>
        )}

        {preview && (
          <>
            <div>
              <h2 className="text-lg font-semibold text-(--text-primary)">{preview.name || t("Group")}</h2>
              <p className="mt-1 text-sm text-(--text-secondary)">
                {tn(preview.memberCount, "{n} member", "{n} members")}
              </p>
            </div>

            <p className="text-sm text-(--text-secondary)">
              {preview.isMember ? t("You're already in this group.") : t("You were invited to join this group.")}
            </p>

            <button
              type="button"
              onClick={() => void join()}
              disabled={joining}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-(--primary) px-3 py-2.5 text-sm font-semibold text-white transition disabled:opacity-60"
            >
              {joining && <Loader2 aria-hidden="true" size={16} className="animate-spin" />}
              {preview.isMember ? t("Open chat") : t("Join group")}
            </button>
          </>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
