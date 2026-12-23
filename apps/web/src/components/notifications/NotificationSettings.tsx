"use client";

import { useEffect, useState } from "react";

import {
  getNotificationPermission,
  getNotificationSettings,
  previewSound,
  requestNotificationPermission,
  RINGTONES,
  saveNotificationSettings,
  type NotificationPermissionState,
  type NotificationSettings as Settings,
  type RingtoneId,
} from "@/lib/chat/notifications";
import { t } from "@/lib/i18n";
import { disablePush, enablePush, getPushState, sendTestPush, type PushState } from "@/lib/push-client";

const PERMISSION_TEXT: Record<NotificationPermissionState, string> = {
  granted: "Allowed in this browser",
  denied: "Blocked in browser settings",
  default: "Not allowed yet",
  unsupported: "Not supported in this browser",
};

const PUSH_TEXT: Record<PushState | "loading", string> = {
  loading: "Checking…",
  on: "On for this device, even when the app is closed",
  off: "Get messages and calls when the app is closed",
  denied: "Blocked in your browser's site settings",
  unsupported: "Not supported here (on iPhone: add to Home Screen first)",
  "not-configured": "Not set up on this server",
};

/** What to do when the push switch can't be used. */
function pushHelp(state: PushState | "loading"): string[] {
  const isIPhone = /iPhone|iPad|iPod/.test(navigator.userAgent);

  switch (state) {
    case "unsupported":
      return isIPhone
        ? [
            t("Open this site in Safari and tap Share."),
            t("Choose “Add to Home Screen”."),
            t("Open the app from its new icon and come back here."),
          ]
        : [t("Use an up-to-date Chrome, Edge, Firefox or Safari, and an address that starts with https://.")];
    case "denied":
      return isIPhone
        ? [t("Open iPhone Settings → Notifications and choose this app."), t("Turn on Allow Notifications and Sounds."), t("Close the app and open it again.")]
        : [
            t("Click the icon to the left of the address and open Site settings."),
            t("Set Notifications to Allow. They never work in a private (Incognito) window."),
            t("Reload the page."),
          ];
    case "not-configured":
      return [t("The owner of this app has to add the VAPID keys to the server and deploy again.")];
    default:
      return [];
  }
}

const BUTTON =
  "rounded-lg border border-(--border) px-3 py-1.5 text-xs text-(--text-primary) transition hover:bg-(--surface-hover) disabled:opacity-60";

/** Notifications and sounds, for this device only. */
export function NotificationSettings() {
  const [settings, setSettings] = useState<Settings>(() => getNotificationSettings());
  const [permission, setPermission] = useState<NotificationPermissionState>(() => getNotificationPermission());
  const [pushState, setPushState] = useState<PushState | "loading">("loading");
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    void getPushState().then((state) => {
      if (active) setPushState(state);
    });

    return () => {
      active = false;
    };
  }, []);

  const update = (change: Partial<Settings>) => {
    const next = { ...settings, ...change };
    setSettings(next);
    saveNotificationSettings(next);
  };

  const handleDesktopToggle = async (desktop: boolean) => {
    update({ desktop });

    if (desktop && permission === "default") {
      setPermission(await requestNotificationPermission());
    }
  };

  const handlePushToggle = async (enabled: boolean) => {
    setBusy(true);
    setError(null);
    setTest("idle");

    if (enabled) {
      const failure = await enablePush();
      setError(failure && t(failure));
    } else {
      await disablePush();
    }

    setPushState(await getPushState());
    setPermission(getNotificationPermission());
    setBusy(false);
  };

  const handleTest = async () => {
    setError(null);
    setTest("sending");

    const failure = await sendTestPush();

    setTest(failure ? "idle" : "sent");
    setError(failure && t(failure));
  };

  const help = pushHelp(pushState);

  return (
    <div className="space-y-3 border-t border-(--border) p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-(--text-muted)">{t("Settings")}</p>

      <ToggleRow
        id="notify-desktop"
        label={t("Desktop notifications")}
        description={t(PERMISSION_TEXT[permission])}
        checked={settings.desktop}
        disabled={permission === "unsupported"}
        onChange={(checked) => void handleDesktopToggle(checked)}
      />

      {settings.desktop && permission === "default" && (
        <button type="button" onClick={async () => setPermission(await requestNotificationPermission())} className={BUTTON}>
          {t("Allow notifications in this browser")}
        </button>
      )}

      <ToggleRow
        id="notify-push"
        label={t("Push notifications")}
        description={t(PUSH_TEXT[pushState])}
        checked={pushState === "on"}
        disabled={busy || (pushState !== "on" && pushState !== "off")}
        onChange={(checked) => void handlePushToggle(checked)}
      />

      {help.length > 0 && (
        <div className="rounded-lg bg-(--surface-hover) p-3 text-xs text-(--text-primary)">
          <p id="push-help" className="mb-1 font-semibold">
            {t("How to turn it on")}
          </p>
          <ol aria-labelledby="push-help" className="list-decimal space-y-1 pl-4">
            {help.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      )}

      {pushState === "on" && (
        <div className="space-y-1.5">
          <button type="button" onClick={() => void handleTest()} disabled={busy || test === "sending"} className={BUTTON}>
            {t("Send a test notification")}
          </button>
          <p role="status" className="text-xs text-(--text-muted)">
            {test === "sending" && t("It comes in 4 seconds: lock your phone now to hear it.")}
            {test === "sent" && t("Sent. If nothing appeared, allow notifications for this app in your device's settings.")}
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}

      <ToggleRow
        id="notify-sound"
        label={t("Message sound")}
        description={t("Play a sound for new messages")}
        checked={settings.sound}
        onChange={(sound) => update({ sound })}
      />

      <ToggleRow
        id="notify-call-sound"
        label={t("Call sound")}
        description={t("Ring when somebody calls")}
        checked={settings.callSound}
        onChange={(callSound) => update({ callSound })}
      />

      <div className="flex items-center justify-between gap-3">
        <label htmlFor="notify-ringtone" className="text-sm text-(--text-primary)">
          {t("Ringtone")}
        </label>
        <select
          id="notify-ringtone"
          value={settings.ringtone}
          onChange={(event) => {
            const ringtone = event.target.value as RingtoneId;
            update({ ringtone });
            previewSound(ringtone);
          }}
          className="rounded-lg border border-(--border) bg-(--surface) px-2 py-1.5 text-base text-(--text-primary) sm:text-sm"
        >
          {RINGTONES.map(({ id, name }) => (
            <option key={id} value={id}>
              {t(name)}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => previewSound("message")} className={BUTTON}>
          {t("Test message sound")}
        </button>
        <button type="button" onClick={() => previewSound(settings.ringtone)} className={BUTTON}>
          {t("Test ringtone")}
        </button>
      </div>

      <p className="text-xs text-(--text-muted)">
        {t("Hear nothing? Turn off silent mode and turn up the volume. While the app is closed, your device plays its own sound.")}
      </p>
    </div>
  );
}

function ToggleRow({
  id,
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center justify-between gap-3">
      <span>
        <span className="block text-sm text-(--text-primary)">{label}</span>
        <span className="block text-xs text-(--text-muted)">{description}</span>
      </span>

      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 accent-(--primary)"
      />
    </label>
  );
}
