"use client";

import { useEffect, useState } from "react";
import { Smartphone } from "lucide-react";

import type { AuthProviders } from "@/lib/auth/providers";

import { PhoneLogin } from "./PhoneLogin";

/* ============================================================
 * SIGN IN WITH GOOGLE, APPLE OR A PHONE NUMBER
 *
 * The same buttons sign in and sign up: a new Google / Apple
 * account or phone number creates the account. Buttons for a
 * provider that isn't turned on in Supabase explain that
 * instead of opening an error page.
 * ============================================================ */

type OAuthProvider = "google" | "apple";

const LABELS: Record<OAuthProvider, string> = { google: "Google", apple: "Apple" };

function GoogleLogo() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="h-5 w-5">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

function AppleLogo() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
      <path d="M16.37 12.6c.02 2.6 2.28 3.47 2.3 3.48-.02.06-.36 1.24-1.19 2.45-.72 1.05-1.46 2.1-2.64 2.12-1.15.02-1.52-.68-2.84-.68-1.31 0-1.73.66-2.82.7-1.13.04-2-1.14-2.72-2.18-1.48-2.14-2.61-6.04-1.09-8.68.75-1.31 2.1-2.14 3.57-2.16 1.11-.02 2.17.75 2.84.75.68 0 1.96-.93 3.31-.79.56.02 2.15.23 3.17 1.71-.08.05-1.89 1.1-1.87 3.28zM14.2 4.24c.6-.73 1.01-1.75.9-2.76-.87.04-1.92.58-2.55 1.31-.56.64-1.05 1.68-.92 2.67.97.08 1.96-.49 2.57-1.22z" />
    </svg>
  );
}

const buttonClass =
  "flex items-center justify-center gap-2.5 rounded-2xl border border-white/10 bg-white/[0.025] px-4 py-3.5 text-sm text-white/75 transition-all hover:border-white/20 hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-50";

export function SocialLogin() {
  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [busy, setBusy] = useState<OAuthProvider | null>(null);
  const [error, setError] = useState("");
  const [showPhone, setShowPhone] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void fetch("/api/auth/providers")
      .then((response) => response.json())
      .then((result) => {
        if (!cancelled && result?.success) setProviders(result.data as AuthProviders);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, []);

  const signInWith = async (provider: OAuthProvider) => {
    setError("");

    if (providers && !providers[provider]) {
      setError(`Sign-in with ${LABELS[provider]} isn't set up yet.`);
      return;
    }

    setBusy(provider);

    // Leaves the page for Google / Apple; they send the user to /auth/callback.
    // The Supabase client (60 kB) is only downloaded by people who need it.
    const problem = await import("@/lib/supabase/client")
      .then(({ createSupabaseBrowserClient }) =>
        createSupabaseBrowserClient().auth.signInWithOAuth({
          provider,
          options: { redirectTo: `${window.location.origin}/auth/callback` },
        }),
      )
      .then(({ error: oauthError }) => oauthError?.message ?? null)
      .catch(() => "Network error. Please try again.");

    if (problem) {
      setError(problem);
      setBusy(null);
    }
  };

  const openPhone = () => {
    setError("");

    if (providers && !providers.phone) {
      setError("Sign-in with a phone number isn't set up yet.");
      return;
    }

    setShowPhone(true);
  };

  if (showPhone) {
    return <PhoneLogin onBack={() => setShowPhone(false)} />;
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <button type="button" onClick={() => void signInWith("google")} disabled={busy !== null} className={buttonClass}>
          <GoogleLogo />
          {busy === "google" ? "Opening Google…" : "Continue with Google"}
        </button>

        <button type="button" onClick={() => void signInWith("apple")} disabled={busy !== null} className={buttonClass}>
          <AppleLogo />
          {busy === "apple" ? "Opening Apple…" : "Continue with Apple"}
        </button>
      </div>

      <button type="button" onClick={openPhone} disabled={busy !== null} className={`${buttonClass} w-full`}>
        <Smartphone aria-hidden="true" size={18} />
        Continue with phone number
      </button>

      {error && (
        <p role="alert" className="rounded-2xl border border-amber-400/20 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          {error}
        </p>
      )}
    </div>
  );
}
