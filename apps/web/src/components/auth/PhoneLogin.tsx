"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";

import { maskPhone, PHONE_CODE_PATTERN } from "@/lib/auth/phone";

/* ============================================================
 * PHONE NUMBER SIGN-IN
 *
 * 1. Number → the server texts a 6-digit code.
 * 2. Code → signed in (a new number creates the account).
 * Accounts with two-factor login then enter their app code.
 * ============================================================ */

interface PhoneLoginProps {
  onBack: () => void;
}

type ApiResult = { success?: boolean; message?: string; data?: { phone?: string; mfaRequired?: boolean } } | null;

async function post(body: Record<string, string>): Promise<{ ok: boolean; result: ApiResult }> {
  const response = await fetch("/api/auth/phone", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);

  const result: ApiResult = response ? await response.json().catch(() => null) : null;
  return { ok: Boolean(response?.ok && result?.success), result };
}

const inputClass =
  "w-full rounded-2xl border border-white/10 bg-white/[0.04] px-5 py-4 text-base text-white outline-none transition placeholder:text-white/25 focus:border-blue-400/60 focus:bg-white/[0.06]";

export function PhoneLogin({ onBack }: PhoneLoginProps) {
  const [phone, setPhone] = useState("");
  // Set once the code was sent: the number as the server understood it.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const sendCode = async (number: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    const { ok, result } = await post({ action: "send", phone: number });
    setBusy(false);

    if (!ok || !result?.data?.phone) {
      setError(result?.message ?? "Couldn't send the code. Try again.");
      return;
    }

    setSentTo(result.data.phone);
    setNotice(`We sent a code to ${maskPhone(result.data.phone)}.`);
  };

  const handleSend = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendCode(phone);
  };

  const handleVerify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!sentTo) return;

    if (!PHONE_CODE_PATTERN.test(code)) {
      setError("Enter the 6-digit code");
      return;
    }

    setBusy(true);
    setError("");
    const { ok, result } = await post({ action: "verify", phone: sentTo, code });

    if (!ok) {
      setBusy(false);
      setError(result?.message ?? "Couldn't sign in. Try again.");
      return;
    }

    // Keep the button disabled while the app loads.
    window.location.href = result?.data?.mfaRequired ? "/auth/login?mfa=1" : "/";
  };

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={sentTo ? () => { setSentTo(null); setCode(""); setError(""); setNotice(""); } : onBack}
        className="flex items-center gap-1.5 text-sm text-white/50 transition-colors hover:text-white"
      >
        <ArrowLeft aria-hidden="true" size={16} />
        {sentTo ? "Use a different number" : "Other ways to sign in"}
      </button>

      {!sentTo ? (
        <form onSubmit={handleSend} className="space-y-3" noValidate>
          <label htmlFor="phone" className="block text-sm font-medium text-white/80">
            Phone number
          </label>
          <input
            id="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="012 345 678"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            className={inputClass}
          />
          <p className="text-xs text-white/35">
            Cambodian numbers can start with 0. For other countries, start with + and the country code.
          </p>
          <button
            type="submit"
            disabled={busy || !phone.trim()}
            className="w-full rounded-2xl bg-gradient-to-r from-sky-500 via-blue-500 to-violet-500 px-5 py-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "Sending code…" : "Send code"}
          </button>
        </form>
      ) : (
        <form onSubmit={(event) => void handleVerify(event)} className="space-y-3" noValidate>
          <label htmlFor="phone-code" className="block text-sm font-medium text-white/80">
            6-digit code
          </label>
          <input
            id="phone-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
            className={`${inputClass} tracking-[0.4em]`}
          />
          <button
            type="submit"
            disabled={busy || code.length !== 6}
            className="w-full rounded-2xl bg-gradient-to-r from-sky-500 via-blue-500 to-violet-500 px-5 py-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void sendCode(sentTo)}
            className="w-full text-sm text-blue-300 transition-colors hover:text-blue-200 disabled:opacity-50"
          >
            Send a new code
          </button>
        </form>
      )}

      {notice && !error && (
        <p role="status" className="text-sm text-emerald-300/90">
          {notice}
        </p>
      )}

      {error && (
        <p role="alert" className="rounded-2xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          {error}
        </p>
      )}
    </div>
  );
}
