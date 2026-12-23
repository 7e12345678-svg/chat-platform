"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, LifeBuoy } from "lucide-react";

import { AdminsOnly } from "@/components/admin/AdminsOnly";
import { t } from "@/lib/i18n";
import { apiRequest, formatPostTime } from "@/lib/posts-client";
import {
  MAX_SUPPORT_LENGTH,
  SUPPORT_STATUSES,
  SUPPORT_TOPICS,
  type AdminSupportRequest,
  type SupportStatus,
} from "@/lib/support-shared";

/* ============================================================
 * /admin/support: what people wrote from Settings → Help &
 * support, and answering it (profiles.is_admin only)
 * ============================================================ */

export default function AdminSupport() {
  const router = useRouter();
  const [status, setStatus] = useState<SupportStatus>("open");
  const [requests, setRequests] = useState<AdminSupportRequest[] | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    void apiRequest<AdminSupportRequest[]>(`/api/admin/support?status=${status}`, { cache: "no-store" }, "Could not load the messages").then(
      (result) => {
        if (!active) return;

        if (result.ok) {
          setError(null);
          setRequests(result.data);
        } else if (result.status === 401) {
          router.replace("/auth/login");
        } else if (result.status === 403) {
          setForbidden(true);
        } else {
          setError(result.message);
          setRequests([]);
        }
      },
    );

    return () => {
      active = false;
    };
  }, [status, router]);

  if (forbidden) {
    return <AdminsOnly />;
  }

  return (
    <main className="min-h-dvh bg-(--background) text-(--text-primary)">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-(--border) bg-(--background) px-4 py-3">
        <div className="flex items-center gap-3">
          <Link href="/admin" className="rounded-md p-1.5 text-(--text-secondary) hover:bg-(--surface-hover)" aria-label={t("Moderation")}>
            <ArrowLeft aria-hidden="true" size={20} />
          </Link>
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <LifeBuoy aria-hidden="true" size={20} className="text-(--primary)" /> {t("Help & support")}
          </h1>
        </div>
        <div className="flex gap-1 rounded-xl bg-(--surface) p-1" role="tablist">
          {SUPPORT_STATUSES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={status === item.id}
              onClick={() => {
                if (item.id === status) return;
                setRequests(null);
                setStatus(item.id);
              }}
              className={[
                "rounded-lg px-3 py-1 text-xs font-medium",
                status === item.id ? "bg-(--primary) text-white" : "text-(--text-secondary) hover:bg-(--surface-hover)",
              ].join(" ")}
            >
              {t(item.label)}
            </button>
          ))}
        </div>
      </header>

      <div className="mx-auto max-w-3xl space-y-3 p-4">
        {error && (
          <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
            {error}
          </p>
        )}

        {requests === null && <p className="py-10 text-center text-sm text-(--text-muted)">{t("Loading...")}</p>}

        {requests?.length === 0 && !error && (
          <p className="py-10 text-center text-sm text-(--text-muted)">{t("No messages here.")}</p>
        )}

        {requests?.map((request) => (
          <RequestCard
            key={request.id}
            request={request}
            onDone={() => setRequests((current) => current?.filter(({ id }) => id !== request.id) ?? null)}
          />
        ))}
      </div>
    </main>
  );
}

function RequestCard({ request, onDone }: { request: AdminSupportRequest; onDone: () => void }) {
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (body: object) => {
    setBusy(true);
    setError(null);

    const result = await apiRequest(
      `/api/admin/support/${encodeURIComponent(request.id)}`,
      { method: "POST", body: JSON.stringify(body) },
      "Could not save the answer",
    );

    setBusy(false);

    if (result.ok) onDone();
    else setError(result.message);
  };

  return (
    <article className="space-y-3 rounded-2xl border border-(--border) bg-(--surface) p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {request.user ? (
            <>
              {request.user.name} <span className="font-normal text-(--text-muted)">@{request.user.username}</span>
            </>
          ) : (
            t("Deleted account")
          )}
        </span>
        <span className="text-xs text-(--text-muted)">
          {t(SUPPORT_TOPICS.find(({ id }) => id === request.topic)?.label ?? request.topic)} · {formatPostTime(request.createdAt)}
        </span>
      </div>

      <p className="whitespace-pre-wrap break-words">{request.message}</p>

      {request.userAgent && <p className="break-words text-xs text-(--text-muted)">{request.userAgent}</p>}

      {request.reply && <p className="whitespace-pre-wrap break-words border-l-4 border-(--primary) pl-3">{request.reply}</p>}

      {request.status === "open" && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void act({ action: "reply", reply });
          }}
          className="space-y-2"
        >
          <textarea
            aria-label={t("Your answer")}
            placeholder={t("Your answer")}
            rows={3}
            value={reply}
            maxLength={MAX_SUPPORT_LENGTH}
            onChange={(event) => setReply(event.target.value)}
            className="w-full rounded-lg border border-(--border) bg-(--background) px-3 py-2 text-base outline-none focus:border-(--primary) sm:text-sm"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || !reply.trim()}
              className="rounded-lg bg-(--primary) px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            >
              {t("Send answer")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void act({ action: "close" })}
              className="rounded-lg border border-(--border) px-3 py-1.5 text-xs font-medium hover:bg-(--surface-hover) disabled:opacity-50"
            >
              {t("Close without answer")}
            </button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="text-red-400">
          {error}
        </p>
      )}
    </article>
  );
}
