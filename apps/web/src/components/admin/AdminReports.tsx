"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, Gauge, LayoutDashboard, LifeBuoy, Newspaper, ShieldCheck, Trash2 } from "lucide-react";

import { AdminsOnly } from "@/components/admin/AdminsOnly";
import { getLocale, t } from "@/lib/i18n";
import { REPORT_REASONS, type AdminAction, type AdminReport, type ReportStatus } from "@/lib/moderation-shared";

/* ============================================================
 * /admin: moderation queue (profiles.is_admin only)
 * ============================================================ */

const STATUSES: { id: ReportStatus; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "resolved", label: "Resolved" },
  { id: "dismissed", label: "Dismissed" },
];

function reasonLabel(id: string) {
  return t(REPORT_REASONS.find((item) => item.id === id)?.label ?? id);
}

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString(getLocale() === "km" ? "km-KH" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function AdminReports() {
  const router = useRouter();
  const [status, setStatus] = useState<ReportStatus>("open");
  const [reports, setReports] = useState<AdminReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const response = await fetch(`/api/admin/reports?status=${status}`, { cache: "no-store" });
        const result = await response.json().catch(() => null);

        if (cancelled) return;

        if (response.status === 401) {
          router.replace("/auth/login");
          return;
        }

        if (response.status === 403) {
          setForbidden(true);
          return;
        }

        if (!response.ok || !result?.success) {
          setError(t(result?.message ?? "Something went wrong"));
          setReports([]);
          return;
        }

        setError(null);
        setReports(result.data as AdminReport[]);
      } catch {
        if (!cancelled) setError(t("Network error. Please try again."));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [status, version, router]);

  const act = async (report: AdminReport, action: AdminAction) => {
    const confirmText =
      action === "ban"
        ? t("Ban {name}? They will be signed out everywhere and can't sign in.", { name: report.target?.name ?? "" })
        : action === "delete_message"
          ? t("Delete this message for everyone?")
          : action === "delete_post"
            ? t("Delete this post for everyone?")
            : null;

    if (confirmText && !window.confirm(confirmText)) {
      return;
    }

    setBusy(`${report.id}:${action}`);
    setError(null);

    try {
      const response = await fetch(`/api/admin/reports/${encodeURIComponent(report.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const result = await response.json().catch(() => null);

      if (!response.ok || !result?.success) {
        setError(t(result?.message ?? "Something went wrong"));
        return;
      }

      setVersion((value) => value + 1);
    } catch {
      setError(t("Network error. Please try again."));
    } finally {
      setBusy(null);
    }
  };

  if (forbidden) {
    return <AdminsOnly />;
  }

  const actionButton = (report: AdminReport, action: AdminAction, label: string, danger = false) => (
    <button
      type="button"
      disabled={Boolean(busy)}
      onClick={() => void act(report, action)}
      className={[
        "rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50",
        danger ? "bg-red-500 text-white hover:bg-red-600" : "border border-(--border) text-(--text-primary) hover:bg-(--surface-hover)",
      ].join(" ")}
    >
      {busy === `${report.id}:${action}` ? "…" : label}
    </button>
  );

  return (
    <main className="min-h-dvh bg-(--background) text-(--text-primary)">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-(--border) bg-(--background) px-4 py-3">
        <div className="flex items-center gap-3">
          <Link href="/" className="rounded-md p-1.5 text-(--text-secondary) hover:bg-(--surface-hover)" aria-label={t("Back to chats")}>
            <ArrowLeft aria-hidden="true" size={20} />
          </Link>
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <ShieldCheck aria-hidden="true" size={20} className="text-(--primary)" /> {t("Moderation")}
          </h1>
          <Link href="/admin/dashboard" className="rounded-md p-1.5 text-(--text-secondary) hover:bg-(--surface-hover)" aria-label={t("Dashboard")} title={t("Dashboard")}>
            <LayoutDashboard aria-hidden="true" size={20} />
          </Link>
          <Link href="/admin/speed" className="rounded-md p-1.5 text-(--text-secondary) hover:bg-(--surface-hover)" aria-label={t("Speed")} title={t("Speed")}>
            <Gauge aria-hidden="true" size={20} />
          </Link>
          <Link href="/admin/support" className="rounded-md p-1.5 text-(--text-secondary) hover:bg-(--surface-hover)" aria-label={t("Help & support")} title={t("Help & support")}>
            <LifeBuoy aria-hidden="true" size={20} />
          </Link>
        </div>
        <div className="flex gap-1 rounded-xl bg-(--surface) p-1" role="tablist">
          {STATUSES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={status === item.id}
              onClick={() => {
                setReports(null);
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

        {reports === null && <p className="py-10 text-center text-sm text-(--text-muted)">{t("Loading...")}</p>}

        {reports?.length === 0 && (
          <p className="py-10 text-center text-sm text-(--text-muted)">{t("No reports here. 🎉")}</p>
        )}

        {reports?.map((report) => (
          <article key={report.id} className="space-y-3 rounded-2xl border border-(--border) bg-(--surface) p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="rounded-full bg-red-500/15 px-2.5 py-0.5 text-xs font-semibold text-red-400">
                {reasonLabel(report.reason)}
              </span>
              <span className="text-xs text-(--text-muted)">{formatWhen(report.createdAt)}</span>
            </div>

            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-(--text-muted)">{t("Reported")}</dt>
              <dd>
                {report.target ? (
                  <>
                    <span className="font-medium">{report.target.name}</span>{" "}
                    <span className="text-(--text-muted)">@{report.target.username}</span>
                    {report.target.bannedAt && (
                      <span className="ml-2 rounded bg-red-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        {t("BANNED")}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-(--text-muted)">{t("Deleted account")}</span>
                )}
              </dd>
              <dt className="text-(--text-muted)">{t("By")}</dt>
              <dd>{report.reporter?.name ?? t("Deleted account")}</dd>
            </dl>

            {report.postId && (
              <blockquote className="rounded-lg border-l-4 border-(--primary) bg-(--background) px-3 py-2 text-sm">
                <p className="mb-1 flex items-center gap-1 text-xs text-(--text-muted)">
                  <Newspaper aria-hidden="true" size={12} /> {t("Post")}
                </p>
                <p className="whitespace-pre-wrap break-words">{report.messageSnapshot || t("(no caption)")}</p>
                {report.postDeleted && (
                  <p className="mt-1 flex items-center gap-1 text-xs text-(--text-muted)">
                    <Trash2 aria-hidden="true" size={12} /> {t("Post deleted")}
                  </p>
                )}
              </blockquote>
            )}

            {report.messageId && (
              <blockquote className="rounded-lg border-l-4 border-(--border) bg-(--background) px-3 py-2 text-sm">
                <p className="whitespace-pre-wrap break-words">{report.messageSnapshot || t("(no text)")}</p>
                {report.messageDeleted && (
                  <p className="mt-1 flex items-center gap-1 text-xs text-(--text-muted)">
                    <Trash2 aria-hidden="true" size={12} /> {t("Message deleted")}
                  </p>
                )}
              </blockquote>
            )}

            {report.details && (
              <p className="text-sm text-(--text-secondary)">
                <span className="text-(--text-muted)">{t("Details")}: </span>
                {report.details}
              </p>
            )}

            {report.status !== "open" && report.resolution && (
              <p className="text-xs text-(--text-muted)">
                {t(report.resolution)}
                {report.resolvedAt ? ` · ${formatWhen(report.resolvedAt)}` : ""}
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              {report.status === "open" && (
                <>
                  {actionButton(report, "dismiss", t("Dismiss"))}
                  {actionButton(report, "resolve", t("Mark resolved"))}
                  {report.messageId && !report.messageDeleted && actionButton(report, "delete_message", t("Delete message"), true)}
                  {report.postId && !report.postDeleted && actionButton(report, "delete_post", t("Delete post"), true)}
                </>
              )}
              {report.target &&
                (report.target.bannedAt
                  ? actionButton(report, "unban", t("Unban"))
                  : actionButton(report, "ban", t("Ban user"), true))}
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}
