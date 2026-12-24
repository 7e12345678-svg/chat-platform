"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, CircleCheck, Eye, EyeOff } from "lucide-react";

import { normalizeEmail, RESET_CODE_PATTERN, RESET_WAIT_SECONDS } from "@/lib/auth/password-reset";
import { t } from "@/lib/i18n";
import { apiRequest } from "@/lib/posts-client";

/* ============================================================
 * FORGOT PASSWORD (on the sign-in page)
 *
 * 1. Email → the server emails a code.
 * 2. Code + new password → saved, signed out everywhere.
 * 3. Back to signing in, with the new password.
 *
 * "I already have a code" is there because a phone may close
 * the app while its owner looks the code up in Mail.
 * ============================================================ */

interface PasswordResetProps {
  /** What was typed on the sign-in form. */
  email?: string;
  /** Back to signing in, with the email typed here. */
  onBack: (email: string) => void;
}

/** null, or why it didn't work. */
async function post(body: Record<string, string>): Promise<string | null> {
  const result = await apiRequest(
    "/api/auth/reset",
    { method: "POST", body: JSON.stringify(body) },
    "Network error. Please try again.",
  );

  if (result.ok) return null;
  if (result.status !== 429) return result.message;

  return result.retryAfter
    ? t("Too many tries. Try again in {n} min.", { n: Math.ceil(result.retryAfter / 60) })
    : t("Too many tries. Please try again later.");
}

const labelClass = "mb-2 block text-sm font-medium text-white/80";
const boxClass =
  "flex items-center rounded-2xl border border-white/10 bg-[#0b1223]/90 transition-all focus-within:border-blue-400/60 focus-within:ring-4 focus-within:ring-blue-500/10";
const inputClass =
  "min-w-0 flex-1 rounded-2xl bg-transparent px-4 py-3.5 text-sm text-white outline-none placeholder:text-white/25 sm:py-4";
const mainButtonClass =
  "w-full rounded-2xl bg-gradient-to-r from-sky-500 via-blue-500 to-violet-500 px-5 py-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60";
const linkButtonClass =
  "w-full text-sm text-blue-300 transition-colors hover:text-blue-200 disabled:cursor-not-allowed disabled:text-white/35";

export default function PasswordReset({ email: typed = "", onBack }: PasswordResetProps) {
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [email, setEmail] = useState(typed);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [wasSent, setWasSent] = useState(false);

  // When another code may be asked for. Real time, not a count of
  // seconds: timers stand still while the phone shows another app.
  const [waitUntil, setWaitUntil] = useState(0);
  const [now, setNow] = useState(0);
  const wait = Math.max(0, Math.ceil((waitUntil - now) / 1000));

  useEffect(() => {
    if (!waitUntil) return;

    const id = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= waitUntil) window.clearInterval(id);
    }, 1000);

    return () => window.clearInterval(id);
  }, [waitUntil]);

  const address = normalizeEmail(email);

  /** The email as the server wants it, or null after saying it's wrong. */
  const checkEmail = () => {
    setError(address ? "" : t("Enter a valid email"));
    return address;
  };

  const sendCode = async () => {
    const to = checkEmail();
    if (!to) return;

    setBusy(true);
    const problem = await post({ action: "send", email: to });
    setBusy(false);

    if (problem) {
      setError(problem);
      return;
    }

    const sentAt = Date.now();
    setNow(sentAt);
    setWaitUntil(sentAt + RESET_WAIT_SECONDS * 1000);
    setWasSent(true);
    setCode("");
    setStep("code");
  };

  const changePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const digits = code.replace(/\s/g, "");

    if (!address || !RESET_CODE_PATTERN.test(digits)) {
      setError(t("Enter the code from the email"));
      return;
    }

    if (password.length < 8) {
      setError(t("Password must be at least 8 characters"));
      return;
    }

    setBusy(true);
    setError("");
    const problem = await post({ action: "change", email: address, code: digits, password });
    setBusy(false);

    if (problem) {
      setError(problem);
      return;
    }

    setStep("done");
  };

  if (step === "done") {
    return (
      <div className="space-y-5 text-center">
        <CircleCheck aria-hidden="true" size={44} className="mx-auto text-emerald-400" />
        <h1 className="text-2xl font-semibold">{t("Your password is changed")}</h1>
        <p className="text-sm leading-6 text-white/55">
          {t("You were signed out on every device. Sign in with your new password.")}
        </p>
        <button type="button" autoFocus onClick={() => onBack(address ?? "")} className={mainButtonClass}>
          {t("Sign in")}
        </button>
      </div>
    );
  }

  const problem = error && (
    <p role="alert" className="rounded-2xl border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
      {error}
    </p>
  );

  return (
    <div className="space-y-6">
      <button
        type="button"
        onClick={() => {
          setError("");
          if (step === "code") setStep("email");
          else onBack(address ?? email);
        }}
        className="flex items-center gap-1.5 text-sm text-white/50 transition-colors hover:text-white"
      >
        <ArrowLeft aria-hidden="true" size={16} />
        {step === "code" ? t("Use a different email") : t("Back to sign in")}
      </button>

      {step === "email" ? (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void sendCode();
          }}
          className="space-y-5"
        >
          <div className="space-y-3">
            <h1 className="text-2xl font-semibold sm:text-3xl">{t("Forgot your password?")}</h1>
            <p className="text-sm leading-6 text-white/55">
              {t("Type your email. We'll send you a code to choose a new password.")}
            </p>
          </div>

          <div>
            <label htmlFor="reset-email" className={labelClass}>
              {t("Email")}
            </label>
            <div className={boxClass}>
              <input
                id="reset-email"
                type="email"
                autoFocus
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className={inputClass}
              />
            </div>
          </div>

          {problem}

          <button type="submit" disabled={busy} className={mainButtonClass}>
            {busy ? t("Sending…") : t("Send code")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (!checkEmail()) return;
              setWasSent(false);
              setStep("code");
            }}
            className={linkButtonClass}
          >
            {t("I already have a code")}
          </button>
        </form>
      ) : (
        <form noValidate onSubmit={(event) => void changePassword(event)} className="space-y-5">
          <div className="space-y-3">
            <h1 className="text-2xl font-semibold sm:text-3xl">{t("Choose a new password")}</h1>
            <p role={wasSent ? "status" : undefined} className="text-sm leading-6 break-words text-white/55">
              {wasSent
                ? t("If an account uses {email}, a code is on its way. It can take a minute. Look in spam too.", {
                    email: address ?? "",
                  })
                : t("Type the code we emailed to {email}.", { email: address ?? "" })}
            </p>
          </div>

          {/* For password managers: whose password this is. */}
          <input type="email" autoComplete="username" value={address ?? ""} readOnly hidden />

          <div>
            <label htmlFor="reset-code" className={labelClass}>
              {t("Code from the email")}
            </label>
            <div className={boxClass}>
              <input
                id="reset-code"
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={12}
                placeholder="123456"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/[^\d ]/g, ""))}
                className={`${inputClass} text-center text-xl tracking-[0.3em]`}
              />
            </div>
          </div>

          <div>
            <label htmlFor="reset-password" className={labelClass}>
              {t("New password")}
            </label>
            <div className={boxClass}>
              <input
                id="reset-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder={t("New password (8+ characters)")}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={inputClass}
              />
              <button
                type="button"
                aria-label={showPassword ? t("Hide password") : t("Show password")}
                onClick={() => setShowPassword((shown) => !shown)}
                className="mr-2 rounded-xl p-2.5 text-white/40 transition-colors hover:bg-white/[0.06] hover:text-white/80"
              >
                {showPassword ? <EyeOff aria-hidden="true" size={18} /> : <Eye aria-hidden="true" size={18} />}
              </button>
            </div>
          </div>

          {problem}

          <button type="submit" disabled={busy} className={mainButtonClass}>
            {t("Change password")}
          </button>
          <button type="button" disabled={busy || wait > 0} onClick={() => void sendCode()} className={linkButtonClass}>
            {wait > 0 ? t("Send a new code in {n} s", { n: wait }) : t("Send a new code")}
          </button>
        </form>
      )}
    </div>
  );
}
