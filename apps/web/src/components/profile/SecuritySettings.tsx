"use client";

import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";

import { describeUserAgent, type ApiSession } from "@/lib/auth/sessions";
import { getLocale, t } from "@/lib/i18n";

/* ============================================================
 * SECURITY: two-factor login + signed-in devices
 *
 * Nothing loads until "Manage" is pressed.
 * ============================================================ */

type Result<T> = { ok: true; data: T } | { ok: false; message: string };

async function call<T>(url: string, init: RequestInit = {}): Promise<Result<T>> {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      ...init,
      headers: init.body ? { "Content-Type": "application/json" } : undefined,
    });
    const result = await response.json().catch(() => null);

    return response.ok && result?.success
      ? { ok: true, data: result.data as T }
      : { ok: false, message: t(result?.message || "Something went wrong") };
  } catch {
    return { ok: false, message: t("Network error. Please try again.") };
  }
}

function formatWhen(iso: string): string {
  const locale = getLocale() === "km" ? "km-KH" : "en-US";
  return new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

const inputClass =
  "h-10 w-full rounded-lg border border-(--border) bg-(--background) px-3 text-center text-lg tracking-[0.3em] text-(--text-primary) outline-none focus:border-(--primary)";

export function SecuritySettings() {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <section className="flex items-center justify-between gap-3 border-t border-(--border) p-5">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-(--text-muted)">{t("Security")}</h3>
          <p className="mt-1 text-sm text-(--text-secondary)">{t("Two-factor login and signed-in devices")}</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="rounded-lg border border-(--border) px-3 py-1.5 text-sm text-(--text-primary) hover:bg-(--surface-hover)"
        >
          {t("Manage")}
        </button>
      </section>
    );
  }

  return (
    <section className="space-y-6 border-t border-(--border) p-5" aria-label={t("Security")}>
      <TwoFactorSection />
      <SessionsSection />
    </section>
  );
}

/* ---------------- two-factor ---------------- */

function TwoFactorSection() {
  const [state, setState] = useState<"loading" | "off" | "setup" | "on" | "disabling">("loading");
  const [setup, setSetup] = useState<{ factorId: string; qrCode: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    void call<{ enabled: boolean }>("/api/auth/mfa").then((result) => {
      if (cancelled) return;

      if (result.ok) {
        setState(result.data.enabled ? "on" : "off");
      } else {
        setError(result.message);
        setState("off");
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const run = async (body: Record<string, unknown>, next: typeof state) => {
    setBusy(true);
    setError(null);
    const result = await call<{ factorId: string; qrCode: string; secret: string }>("/api/auth/mfa", {
      method: "POST",
      body: JSON.stringify(body),
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    if (body.action === "enroll") {
      setSetup(result.data);
    }

    setCode("");
    setState(next);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
          {t("Two-factor login")}
        </h3>
        {state === "on" && (
          <span className="flex items-center gap-1 text-xs font-medium text-(--success)">
            <ShieldCheck aria-hidden="true" size={14} /> {t("On")}
          </span>
        )}
      </div>

      {state === "loading" && <p className="text-sm text-(--text-muted)">{t("Loading...")}</p>}

      {state === "off" && (
        <>
          <p className="text-sm text-(--text-secondary)">
            {t("Protect your account with a code from an authenticator app (Google Authenticator, 1Password, Authy…).")}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run({ action: "enroll" }, "setup")}
            className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? t("Starting…") : t("Turn on two-factor login")}
          </button>
        </>
      )}

      {state === "setup" && setup && (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run({ action: "confirm", factorId: setup.factorId, code }, "on");
          }}
        >
          <p className="text-sm text-(--text-secondary)">
            {t("1. Scan this QR code with your authenticator app.")}
          </p>
          <div className="flex justify-center rounded-xl bg-white p-3">
            {/* SVG data URL from Supabase Auth. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qrCode} alt={t("QR code for your authenticator app")} className="h-44 w-44" />
          </div>
          <p className="text-xs text-(--text-muted)">
            {t("Can't scan? Enter this key:")}{" "}
            <code className="select-all break-all rounded bg-(--background) px-1 py-0.5 text-(--text-primary)">
              {setup.secret}
            </code>
          </p>
          <p className="text-sm text-(--text-secondary)">{t("2. Enter the 6-digit code it shows.")}</p>
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/[^\d ]/g, ""))}
            aria-label={t("Authentication code")}
            placeholder="123456"
            className={inputClass}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setSetup(null);
                setState("off");
              }}
              className="rounded-xl px-4 py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              disabled={busy || code.replace(/\s/g, "").length !== 6}
              className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy ? t("Checking…") : t("Turn on")}
            </button>
          </div>
        </form>
      )}

      {state === "on" && (
        <>
          <p className="text-sm text-(--text-secondary)">
            {t("You'll be asked for a code from your app each time you sign in.")}
          </p>
          <button
            type="button"
            onClick={() => setState("disabling")}
            className="text-sm text-red-400 hover:underline"
          >
            {t("Turn off two-factor login")}
          </button>
        </>
      )}

      {state === "disabling" && (
        <form
          className="space-y-2 rounded-lg bg-red-500/10 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run({ action: "disable", code }, "off");
          }}
        >
          <p className="text-sm text-(--text-secondary)">{t("Enter a current code to turn it off.")}</p>
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/[^\d ]/g, ""))}
            aria-label={t("Authentication code")}
            placeholder="123456"
            className={inputClass}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setState("on")}
              className="rounded-lg px-3 py-1.5 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              disabled={busy || code.replace(/\s/g, "").length !== 6}
              className="rounded-lg bg-red-500 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {t("Turn off")}
            </button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

/* ---------------- sessions ---------------- */

function SessionsSection() {
  const [sessions, setSessions] = useState<ApiSession[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const result = await call<ApiSession[]>("/api/account/sessions");

    if (result.ok) {
      setSessions(result.data);
    } else {
      setError(result.message);
      setSessions([]);
    }
  };

  useEffect(() => {
    void call<ApiSession[]>("/api/account/sessions").then((result) => {
      if (result.ok) {
        setSessions(result.data);
      } else {
        setError(result.message);
        setSessions([]);
      }
    });
  }, []);

  const revoke = async (body: { sessionId: string } | { others: true }, key: string) => {
    setBusy(key);
    setError(null);
    const result = await call<{ removed: number }>("/api/account/sessions", {
      method: "DELETE",
      body: JSON.stringify(body),
    });
    setBusy(null);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    await load();
  };

  const others = sessions?.filter((session) => !session.current) ?? [];

  return (
    <div className="space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
        {t("Where you're signed in")}
      </h3>

      {sessions === null ? (
        <p className="text-sm text-(--text-muted)">{t("Loading...")}</p>
      ) : (
        <ul className="space-y-2">
          {sessions.map((session) => {
            const device = describeUserAgent(session.userAgent);

            return (
              <li key={session.id} className="flex items-start gap-3 rounded-lg bg-(--background) p-3">
                <span className="text-xl" aria-hidden>
                  {device.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-(--text-primary)">
                    {t("{browser} on {os}", { browser: device.browser, os: device.os })}
                    {session.current && (
                      <span className="ml-2 rounded-full bg-(--success)/15 px-2 py-0.5 text-[10px] font-semibold text-(--success)">
                        {t("This device")}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-(--text-muted)">
                    {[session.ip, t("Active {when}", { when: formatWhen(session.lastActiveAt) })]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                {!session.current && (
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => void revoke({ sessionId: session.id }, session.id)}
                    className="shrink-0 rounded-lg px-2 py-1 text-xs text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                  >
                    {busy === session.id ? "…" : t("Sign out")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {others.length > 0 && (
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void revoke({ others: true }, "others")}
          className="w-full rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-400 hover:bg-red-500/10 disabled:opacity-50"
        >
          {busy === "others" ? "…" : t("Sign out all other devices")}
        </button>
      )}

      <p className="text-xs text-(--text-muted)">
        {t("A signed-out device can't refresh its login; any open page stops working within minutes.")}
      </p>

      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
