"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import { AccountSettings } from "@/components/profile/AccountSettings";
import { AppearanceSettings } from "@/components/profile/AppearanceSettings";
import { SecuritySettings } from "@/components/profile/SecuritySettings";
import { SupportSettings } from "./SupportSettings";
import {
  getInitial,
  type MessagePrivacy,
  type Profile,
} from "@/lib/profiles/profile";
import { t } from "@/lib/i18n";
import { shrinkPhoto } from "@/lib/shrink-photo";

/** The own profile may also carry the message privacy setting. */
type SettingsProfile = Profile & { messagePrivacy?: MessagePrivacy };

/* ============================================================
 * TYPES
 * ============================================================ */

export interface ProfileSettingsDialogProps {
  open: boolean;
  profile: SettingsProfile | null;
  onClose: () => void;
  /** Called with the saved profile after each successful change. */
  onProfileChange: (profile: SettingsProfile) => void;
  /** Called after the account was deleted. Without it, no Account section. */
  onAccountDeleted?: () => void;
  /** Start at Help & support. */
  openSupport?: boolean;
}

const ACCEPTED_IMAGE_TYPES = "image/png,image/jpeg,image/webp,image/gif";
const MAX_AVATAR_SIZE_BYTES = 2 * 1024 * 1024;
/** Sharp enough for the largest place it's shown. */
const AVATAR_SIDE = 512;
const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;

/** Send a request and return the saved profile, or throw. */
async function requestProfile(
  url: string,
  init: RequestInit,
): Promise<SettingsProfile> {
  const response = await fetch(url, init);
  const result = await response.json().catch(() => null);

  if (!response.ok || !result?.success) {
    throw new Error(result?.message || t("Something went wrong"));
  }

  return result.data as SettingsProfile;
}

/* ============================================================
 * COMPONENT
 * ============================================================ */

/**
 * Edit the signed-in user's photo, display name and username.
 * Rendered only while open, so the form resets each time.
 */
export function ProfileSettingsDialog(props: ProfileSettingsDialogProps) {
  if (!props.open || !props.profile) {
    return null;
  }

  return <ProfileSettingsContent {...props} profile={props.profile} />;
}

function ProfileSettingsContent({
  profile,
  onClose,
  onProfileChange,
  onAccountDeleted,
  openSupport = false,
}: ProfileSettingsDialogProps & { profile: SettingsProfile }) {
  const savedPrivacy: MessagePrivacy = profile.messagePrivacy ?? "everyone";
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [messagePrivacy, setMessagePrivacy] =
    useState<MessagePrivacy>(savedPrivacy);
  const [username, setUsername] = useState(profile.username);
  const [avatarUrl, setAvatarUrl] = useState(profile.avatarUrl);
  const [busy, setBusy] = useState<"save" | "avatar" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, busy]);

  /* ----------------------------------------------------------
   * Photo
   * ---------------------------------------------------------- */

  const handleAvatarFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }

    if (!ACCEPTED_IMAGE_TYPES.split(",").includes(file.type)) {
      setError(t("Use a PNG, JPEG, WebP or GIF image"));
      return;
    }

    setBusy("avatar");
    setError(null);
    setSaved(false);

    const photo = await shrinkPhoto(file, AVATAR_SIDE);

    if (photo.size > MAX_AVATAR_SIZE_BYTES) {
      setError(t("Image must be 2 MB or smaller"));
      setBusy(null);
      return;
    }

    const formData = new FormData();
    formData.append("file", photo);

    try {
      const updated = await requestProfile("/api/profile/avatar", {
        method: "POST",
        body: formData,
      });

      setAvatarUrl(updated.avatarUrl);
      onProfileChange(updated);
    } catch (uploadError) {
      setError(
        uploadError instanceof Error ? uploadError.message : t("Upload failed"),
      );
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveAvatar = async () => {
    setBusy("avatar");
    setError(null);
    setSaved(false);

    try {
      const updated = await requestProfile("/api/profile/avatar", {
        method: "DELETE",
      });

      setAvatarUrl(updated.avatarUrl);
      onProfileChange(updated);
    } catch (removeError) {
      setError(
        removeError instanceof Error ? removeError.message : t("Remove failed"),
      );
    } finally {
      setBusy(null);
    }
  };

  /* ----------------------------------------------------------
   * Name + username
   * ---------------------------------------------------------- */

  const trimmedDisplayName = displayName.trim();
  const normalizedUsername = username.trim().toLowerCase();

  const changes: {
    displayName?: string;
    username?: string;
    messagePrivacy?: MessagePrivacy;
  } = {};

  if (trimmedDisplayName !== profile.displayName) {
    changes.displayName = trimmedDisplayName;
  }

  if (normalizedUsername !== profile.username) {
    changes.username = normalizedUsername;
  }

  if (messagePrivacy !== savedPrivacy) {
    changes.messagePrivacy = messagePrivacy;
  }

  const hasChanges = Object.keys(changes).length > 0;

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();

    if (!hasChanges || busy) {
      return;
    }

    if (!trimmedDisplayName) {
      setError(t("Display name is required"));
      return;
    }

    if (!USERNAME_PATTERN.test(normalizedUsername)) {
      setError(
        t("Username must be 3–20 characters: lowercase letters, numbers or _"),
      );
      return;
    }

    setBusy("save");
    setError(null);
    setSaved(false);

    try {
      const updated = await requestProfile("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });

      onProfileChange(updated);
      setSaved(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : t("Save failed"));
    } finally {
      setBusy(null);
    }
  };

  /* ----------------------------------------------------------
   * RENDER
   * ---------------------------------------------------------- */

  return (
    <div
      className="fixed inset-0 z-100 flex items-start justify-center bg-black/60 px-4 pt-[10vh] backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-settings-title"
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl border border-(--border) bg-(--surface) shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-(--border) px-4 py-3">
          <h2
            id="profile-settings-title"
            className="text-sm font-semibold text-(--text-primary)"
          >
            {t("Profile settings")}
          </h2>

          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busy)}
            aria-label={t("Close")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-lg text-(--text-muted) transition-colors hover:bg-(--surface-hover) hover:text-(--text-primary) disabled:opacity-40"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-5 p-5">
          {/* Photo */}
          <div className="flex items-center gap-4">
            <Avatar
              src={avatarUrl ?? undefined}
              alt={profile.displayName}
              fallback={getInitial(trimmedDisplayName || profile.displayName)}
              size="xl"
            />

            <div className="flex flex-wrap gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_IMAGE_TYPES}
                className="hidden"
                aria-label={t("Upload photo")}
                onChange={(event) => {
                  void handleAvatarFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={Boolean(busy)}
                className="rounded-lg border border-(--border) px-3 py-1.5 text-sm text-(--text-primary) transition-colors hover:bg-(--surface-hover) disabled:opacity-50"
              >
                {busy === "avatar" ? t("Uploading…") : t("Change photo")}
              </button>

              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => void handleRemoveAvatar()}
                  disabled={Boolean(busy)}
                  className="rounded-lg px-3 py-1.5 text-sm text-red-400 transition-colors hover:bg-red-500/10 disabled:opacity-50"
                >
                  {t("Remove")}
                </button>
              )}
            </div>
          </div>

          {/* Display name */}
          <div className="space-y-1.5">
            <label
              htmlFor="settings-display-name"
              className="text-xs font-medium text-(--text-secondary)"
            >
              {t("Display name")}
            </label>
            <input
              id="settings-display-name"
              type="text"
              value={displayName}
              maxLength={50}
              onChange={(event) => {
                setDisplayName(event.target.value);
                setSaved(false);
                setError(null);
              }}
              className="h-10 w-full rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none focus:border-(--primary) focus:ring-2 focus:ring-(--primary)/20"
            />
          </div>

          {/* Username */}
          <div className="space-y-1.5">
            <label
              htmlFor="settings-username"
              className="text-xs font-medium text-(--text-secondary)"
            >
              {t("Username")}
            </label>
            <div className="flex h-10 items-center rounded-lg border border-(--border) bg-(--background) px-3 focus-within:border-(--primary) focus-within:ring-2 focus-within:ring-(--primary)/20">
              <span className="text-sm text-(--text-muted)">@</span>
              <input
                id="settings-username"
                type="text"
                value={username}
                maxLength={20}
                onChange={(event) => {
                  setUsername(event.target.value.toLowerCase());
                  setSaved(false);
                  setError(null);
                }}
                autoComplete="off"
                className="h-full w-full bg-transparent pl-0.5 text-sm text-(--text-primary) outline-none"
              />
            </div>
          </div>

          {/* Who can start a direct chat with me */}
          <div className="space-y-1.5">
            <label
              htmlFor="settings-message-privacy"
              className="text-xs font-medium text-(--text-secondary)"
            >
              {t("Who can message me")}
            </label>
            <select
              id="settings-message-privacy"
              value={messagePrivacy}
              onChange={(event) => {
                setMessagePrivacy(event.target.value as MessagePrivacy);
                setSaved(false);
                setError(null);
              }}
              className="h-10 w-full rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none focus:border-(--primary) focus:ring-2 focus:ring-(--primary)/20"
            >
              <option value="everyone">{t("Everyone")}</option>
              <option value="friends">{t("Friends only")}</option>
            </select>
            <p className="text-xs text-(--text-muted)">
              {t("Applies to new chats. Existing chats stay open.")}
            </p>
          </div>

          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}

          {saved && !error && (
            <p role="status" className="text-sm text-(--success)">
              {t("Saved")}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!hasChanges || Boolean(busy)}
              className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy === "save" ? t("Saving…") : t("Save")}
            </button>
          </div>
        </form>

        <AppearanceSettings />

        {onAccountDeleted && <SecuritySettings />}

        <SupportSettings open={openSupport} />

        {onAccountDeleted && <AccountSettings onAccountDeleted={onAccountDeleted} />}
      </div>
    </div>
  );
}
