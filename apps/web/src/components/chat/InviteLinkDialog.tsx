"use client";

import { useEffect, useState } from "react";
import { Copy, Link2, Loader2, RefreshCw, Share2, X } from "lucide-react";

import { attempt } from "@/lib/attempt";
import { inviteLink } from "@/lib/chat/invites-shared";
import { t } from "@/lib/i18n";

/* ============================================================
 * GROUP INVITE LINK (group info → Invite link)
 *
 * Every member sees the link and its QR code and can share
 * them; only the owner makes a new link (the old one stops
 * working) or turns it off. The QR library loads only here.
 * ============================================================ */

interface InviteLinkDialogProps {
  conversationId: string;
  groupName: string;
  onClose: () => void;
}

interface InviteState {
  code: string | null;
  canManage: boolean;
}

type Answer = { ok: true; data: InviteState } | { ok: false; message: string };

const inviteApiUrl = (conversationId: string) => `/api/conversations/${encodeURIComponent(conversationId)}/invite`;

function callInviteApi(conversationId: string, method: "GET" | "POST" | "DELETE", fallback: string): Promise<Answer> {
  return attempt(
    async (): Promise<Answer> => {
      const response = await fetch(inviteApiUrl(conversationId), { method, cache: "no-store" });
      const body = (await response.json().catch(() => null)) as { data?: InviteState; message?: string } | null;

      if (response.ok && body?.data) return { ok: true, data: body.data };
      return { ok: false, message: response.status === 403 ? t("Only the group owner can change the invite link") : fallback };
    },
    (): Answer => ({ ok: false, message: fallback }),
  );
}

/** The link as a QR code picture (an SVG data address). */
async function qrPicture(link: string): Promise<string> {
  const qrcode = await import("qrcode");
  const svg = await qrcode.toString(link, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function InviteLinkDialog({ conversationId, groupName, onClose }: InviteLinkDialogProps) {
  const [invite, setInvite] = useState<InviteState | null>(null);
  const [qr, setQr] = useState<{ link: string; picture: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const link = invite?.code ? inviteLink(window.location.origin, invite.code) : null;

  useEffect(() => {
    let cancelled = false;

    void callInviteApi(conversationId, "GET", t("Could not load the invite link")).then((answer) => {
      if (cancelled) return;
      if (answer.ok) setInvite(answer.data);
      else setError(answer.message);
    });

    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  useEffect(() => {
    if (!link) return;
    let cancelled = false;

    void attempt(
      () => qrPicture(link),
      () => null,
    ).then((picture) => {
      if (!cancelled && picture) setQr({ link, picture });
    });

    return () => {
      cancelled = true;
    };
  }, [link]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  const change = async (method: "POST" | "DELETE") => {
    setBusy(true);
    setError(null);
    setCopied(false);

    const answer = await callInviteApi(
      conversationId,
      method,
      method === "POST" ? t("Could not make the invite link") : t("Could not turn off the invite link"),
    );

    if (answer.ok) setInvite(answer.data);
    else setError(answer.message);
    setBusy(false);
  };

  const copy = async () => {
    if (!link) return;
    const done = await attempt(
      async () => {
        await navigator.clipboard.writeText(link);
        return true;
      },
      () => false,
    );
    setCopied(done);
    if (!done) setError(t("Could not copy the link"));
  };

  const share = () => {
    if (!link) return;
    void navigator.share?.({ title: groupName, text: t("Join {name}", { name: groupName }), url: link }).catch(() => undefined);
  };

  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const button =
    "flex items-center justify-center gap-2 rounded-xl border border-(--border) px-3 py-2.5 text-sm font-medium text-(--text-primary) transition hover:bg-(--surface-hover) disabled:opacity-60";

  return (
    <div
      className="fixed inset-0 z-60 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Invite link")}
        className="max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-2xl border border-(--border) bg-(--surface) p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl sm:pb-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold text-(--text-primary)">
            <Link2 aria-hidden="true" size={18} className="text-(--primary)" />
            {t("Invite link")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t("Close")}
            className="rounded-md p-1.5 text-(--text-muted) hover:bg-(--surface-hover)"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        {!invite && !error && (
          <p role="status" className="flex items-center gap-2 text-sm text-(--text-secondary)">
            <Loader2 aria-hidden="true" size={16} className="animate-spin" />
            {t("Loading…")}
          </p>
        )}

        {invite && link && (
          <>
            <p className="text-sm text-(--text-secondary)">
              {t("Anyone with this link or QR code can join {name}.", { name: groupName })}
            </p>

            <div className="flex justify-center">
              {qr?.link === link ? (
                // eslint-disable-next-line @next/next/no-img-element -- a generated data: picture, nothing to optimize
                <img src={qr.picture} alt={t("QR code for the invite link")} width={208} height={208} className="rounded-xl bg-white p-2" />
              ) : (
                <div className="flex h-52 w-52 items-center justify-center rounded-xl bg-(--background)">
                  <Loader2 aria-hidden="true" size={20} className="animate-spin text-(--text-muted)" />
                </div>
              )}
            </div>

            <input
              readOnly
              value={link}
              aria-label={t("Invite link")}
              onFocus={(event) => event.currentTarget.select()}
              className="w-full rounded-xl border border-(--border) bg-(--background) px-3 py-2.5 text-sm text-(--text-primary)"
            />

            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => void copy()} className={button}>
                <Copy aria-hidden="true" size={16} />
                {copied ? t("Copied") : t("Copy link")}
              </button>
              {canShare ? (
                <button type="button" onClick={share} className={button}>
                  <Share2 aria-hidden="true" size={16} />
                  {t("Share")}
                </button>
              ) : null}
            </div>

            {invite.canManage && (
              <div className="grid grid-cols-2 gap-2 border-t border-(--border) pt-4">
                <button type="button" onClick={() => void change("POST")} disabled={busy} className={button}>
                  <RefreshCw aria-hidden="true" size={16} />
                  {t("New link")}
                </button>
                <button
                  type="button"
                  onClick={() => void change("DELETE")}
                  disabled={busy}
                  className="rounded-xl border border-red-500/40 px-3 py-2.5 text-sm font-medium text-red-400 transition hover:bg-red-500/10 disabled:opacity-60"
                >
                  {t("Turn off link")}
                </button>
                <p className="col-span-2 text-xs text-(--text-muted)">{t("A new link stops the old one from working.")}</p>
              </div>
            )}
          </>
        )}

        {invite && !link && (
          invite.canManage ? (
            <>
              <p className="text-sm text-(--text-secondary)">
                {t("Make a link or QR code that lets people join {name}.", { name: groupName })}
              </p>
              <button
                type="button"
                onClick={() => void change("POST")}
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-(--primary) px-3 py-2.5 text-sm font-semibold text-white transition disabled:opacity-60"
              >
                {busy ? <Loader2 aria-hidden="true" size={16} className="animate-spin" /> : <Link2 aria-hidden="true" size={16} />}
                {t("Create invite link")}
              </button>
            </>
          ) : (
            <p className="text-sm text-(--text-secondary)">{t("The group owner hasn't made an invite link.")}</p>
          )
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
