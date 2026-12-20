"use client";

import { useEffect, useState } from "react";
import { LocateFixed, MapPin, X } from "lucide-react";

import { readLocation, type MessageLocation } from "@/lib/chat/location";
import { t } from "@/lib/i18n";

import { LocationMap } from "./LocationCard";

/* ============================================================
 * SEND LOCATION
 *
 * Asks the browser for the current position (it shows its own
 * permission prompt), previews it on a map, and sends it only
 * when the user taps Send.
 * ============================================================ */

interface LocationDialogProps {
  onClose: () => void;
  /** Resolves to an error message, or null when sent. */
  onSend: (location: MessageLocation) => Promise<string | null>;
}

type State =
  | { phase: "locating" }
  | { phase: "found"; location: MessageLocation }
  | { phase: "error"; message: string };

const POSITION_OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 };

function positionError(error: GeolocationPositionError | null): string {
  if (error?.code === 1) return t("Location access is blocked. Allow it in your browser settings and try again.");
  if (error?.code === 3) return t("Finding your location took too long. Try again.");
  return t("Couldn't find your location. Try again.");
}

/** Current position, or an error message (never throws). */
function locate(): Promise<State> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation || !window.isSecureContext) {
      resolve({ phase: "error", message: t("Location isn't available here (it needs a secure https page).") });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const location = readLocation({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
        });

        resolve(location ? { phase: "found", location } : { phase: "error", message: positionError(null) });
      },
      (error) => resolve({ phase: "error", message: positionError(error) }),
      POSITION_OPTIONS,
    );
  });
}

export function LocationDialog({ onClose, onSend }: LocationDialogProps) {
  const [state, setState] = useState<State>({ phase: "locating" });
  const [attempt, setAttempt] = useState(0);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    void locate().then((next) => {
      if (!cancelled) setState(next);
    });

    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !sending) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, sending]);

  const retry = () => {
    setState({ phase: "locating" });
    setAttempt((value) => value + 1);
  };

  const send = async () => {
    if (state.phase !== "found" || sending) return;

    setSending(true);
    setSendError(null);
    const failure = await onSend(state.location);
    setSending(false);

    if (failure) {
      setSendError(failure);
      return;
    }

    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-60 flex items-end justify-center bg-black/60 p-4 sm:items-center"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !sending) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Send location")}
        className="w-full max-w-sm space-y-3 rounded-2xl border border-(--border) bg-(--surface) p-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold text-(--text-primary)">
            <MapPin aria-hidden="true" size={18} className="text-(--primary)" />
            {t("Send location")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            aria-label={t("Close")}
            className="rounded-md p-1.5 text-(--text-muted) hover:bg-(--surface-hover)"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        {state.phase === "locating" && (
          <div role="status" className="flex h-44 flex-col items-center justify-center gap-2 rounded-xl bg-(--surface-hover) text-sm text-(--text-secondary)">
            <LocateFixed aria-hidden="true" size={28} className="animate-pulse text-(--primary)" />
            {t("Finding your location…")}
          </div>
        )}

        {state.phase === "found" && (
          <>
            {/* Fits a 360px-wide phone. */}
            <div className="flex justify-center">
              <LocationMap location={state.location} width={296} height={180} />
            </div>
            <p className="text-xs text-(--text-muted)">
              {state.location.accuracy
                ? t("Accurate to about {n} m", { n: state.location.accuracy })
                : t("Your current location")}
            </p>
          </>
        )}

        {state.phase === "error" && (
          <div role="alert" className="space-y-3 rounded-xl bg-red-500/10 p-3 text-sm text-red-400">
            <p>{state.message}</p>
            <button
              type="button"
              onClick={retry}
              className="rounded-lg bg-(--surface-hover) px-3 py-1.5 text-xs font-medium text-(--text-primary)"
            >
              {t("Try again")}
            </button>
          </div>
        )}

        {sendError && (
          <p role="alert" className="text-sm text-red-400">
            {sendError}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            className="rounded-xl px-4 py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            {t("Cancel")}
          </button>
          <button
            type="button"
            onClick={() => void send()}
            disabled={state.phase !== "found" || sending}
            className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sending ? t("Sending…") : t("Send")}
          </button>
        </div>
      </div>
    </div>
  );
}
