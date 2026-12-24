"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { RESET_PARAM } from "@/lib/auth/password-reset";
import { t } from "@/lib/i18n";

export interface AccountSettingsProps {
  /** Called after the account was deleted (go to login). */
  onAccountDeleted: () => void;
}

const inputClass =
  "h-10 w-full rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none focus:border-(--primary) focus:ring-2 focus:ring-(--primary)/20";

async function send(url: string, method: string, body: unknown): Promise<string | null> {
  try {
    const response = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => null);

    return response.ok && result?.success ? null : result?.message || t("Something went wrong");
  } catch {
    return t("Network error. Please try again.");
  }
}

/** Provider names, for "You sign in with …". */
const METHOD_LABELS: Record<string, string> = { google: "Google", apple: "Apple", phone: "Phone number" };

/** Change password + delete account, inside Profile settings. */
export function AccountSettings({ onAccountDeleted }: AccountSettingsProps) {
  /* ---------- how I sign in ---------- */
  // Until this loads, assume a password (the server checks either way).
  const [passwordless, setPasswordless] = useState(false);
  const [methods, setMethods] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;

    void fetch("/api/account")
      .then((response) => response.json())
      .then((result) => {
        if (cancelled || !result?.success) return;
        setPasswordless(result.data.hasPassword === false);
        setMethods(result.data.methods ?? []);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, []);

  /* ---------- change password ---------- */
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);

  /* ---------- delete account ---------- */
  const [isDeleting, setIsDeleting] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleChangePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPasswordSaved(false);

    if (newPassword.length < 8) {
      setPasswordError(t("Password must be at least 8 characters"));
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordError(t("The new passwords don't match"));
      return;
    }

    setPasswordBusy(true);
    setPasswordError(null);

    const error = await send("/api/account/password", "POST", { currentPassword, newPassword });

    setPasswordBusy(false);

    if (error) {
      setPasswordError(error);
      return;
    }

    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordSaved(true);
  };

  const handleDelete = async (event: React.FormEvent) => {
    event.preventDefault();

    if (deleteConfirm !== "DELETE" || (!passwordless && !deletePassword)) {
      return;
    }

    setDeleteBusy(true);
    setDeleteError(null);

    const error = await send("/api/account", "DELETE", {
      ...(passwordless ? {} : { password: deletePassword }),
      confirm: deleteConfirm,
    });

    setDeleteBusy(false);

    if (error) {
      setDeleteError(error);
      return;
    }

    onAccountDeleted();
  };

  return (
    <div className="space-y-5 border-t border-(--border) p-5">
      {/* ---------------- Password ---------------- */}
      {passwordless ? (
        <p className="text-sm text-(--text-secondary)">
          {t("You sign in with {methods}, so there is no password to change.", {
            methods: methods.map((method) => t(METHOD_LABELS[method] ?? method)).join(", "),
          })}
        </p>
      ) : (
        <form onSubmit={handleChangePassword} className="space-y-2" aria-label={t("Change password")}>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
            {t("Change password")}
          </h3>

          <input
            type="password"
            autoComplete="current-password"
            placeholder={t("Current password")}
            aria-label={t("Current password")}
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            className={inputClass}
          />
          <Link
            href={`/auth/login?${RESET_PARAM}=1`}
            className="inline-block py-1 text-xs text-(--primary) hover:underline"
          >
            {t("Forgot your current password?")}
          </Link>
          <input
            type="password"
            autoComplete="new-password"
            placeholder={t("New password (8+ characters)")}
            aria-label={t("New password")}
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            className={inputClass}
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder={t("Confirm new password")}
            aria-label={t("Confirm new password")}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            className={inputClass}
          />

          {passwordError && (
            <p role="alert" className="text-sm text-red-400">
              {passwordError}
            </p>
          )}
          {passwordSaved && (
            <p role="status" className="text-sm text-(--success)">
              {t("Password changed")}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={passwordBusy || !currentPassword || !newPassword || !confirmPassword}
              className="rounded-xl border border-(--border) px-4 py-2 text-sm text-(--text-primary) transition hover:bg-(--surface-hover) disabled:cursor-not-allowed disabled:opacity-50"
            >
              {passwordBusy ? t("Saving…") : t("Change password")}
            </button>
          </div>
        </form>
      )}

      {/* ---------------- Danger zone ---------------- */}
      <div className="space-y-2 rounded-xl border border-red-500/30 p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-red-400">
          {t("Delete account")}
        </h3>

        {!isDeleting ? (
          <>
            <p className="text-xs text-(--text-secondary)">
              {t("Permanently delete your account. You leave all chats, and your messages and files are removed. This cannot be undone.")}
            </p>
            <button
              type="button"
              onClick={() => setIsDeleting(true)}
              className="rounded-lg px-3 py-1.5 text-sm text-red-400 transition hover:bg-red-500/10"
            >
              {t("Delete my account…")}
            </button>
          </>
        ) : (
          <form onSubmit={handleDelete} className="space-y-2" aria-label={t("Delete account")}>
            {passwordless ? (
              <p className="text-xs text-(--text-secondary)">
                {t("You must have signed in within the last 10 minutes.")}
              </p>
            ) : (
              <input
                type="password"
                autoComplete="current-password"
                placeholder={t("Your password")}
                aria-label={t("Password to delete account")}
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
                className={inputClass}
              />
            )}
            <input
              type="text"
              placeholder='Type "DELETE" to confirm'
              aria-label={t("Type DELETE to confirm")}
              value={deleteConfirm}
              onChange={(event) => setDeleteConfirm(event.target.value)}
              className={inputClass}
            />

            {deleteError && (
              <p role="alert" className="text-sm text-red-400">
                {deleteError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsDeleting(false);
                  setDeletePassword("");
                  setDeleteConfirm("");
                  setDeleteError(null);
                }}
                disabled={deleteBusy}
                className="rounded-lg px-3 py-1.5 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
              >
                {t("Cancel")}
              </button>
              <button
                type="submit"
                disabled={deleteBusy || deleteConfirm !== "DELETE" || (!passwordless && !deletePassword)}
                className="rounded-lg bg-red-500 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deleteBusy ? t("Deleting…") : t("Delete forever")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
