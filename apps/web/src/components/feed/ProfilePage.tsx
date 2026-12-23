"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, Clapperboard, FileText, Grid3x3, ImageIcon, MessageCircle, Pencil, Plus, Radio, UserCheck, UserPlus, type LucideIcon } from "lucide-react";

import { LiveRecordings } from "@/components/live/LiveRecordings";
import { Avatar } from "@/components/ui/Avatar";
import { t, tn } from "@/lib/i18n";
import { MAX_BIO_LENGTH, type ApiPost, type SocialProfile } from "@/lib/posts-shared";
import { apiRequest, formatCount } from "@/lib/posts-client";
import { getInitial, type Profile } from "@/lib/profiles/profile";
import { shrinkPhoto } from "@/lib/shrink-photo";

import { PostGridPane } from "./PostGrid";

export interface ProfilePageProps {
  me: Profile | null;
  /** Id or username. */
  idOrUsername: string;
  created?: ApiPost | null;
  onOpenProfile: (idOrUsername: string) => void;
  onOpenTag: (tag: string) => void;
  onReport: (post: ApiPost) => void;
  onToast: (message: string) => void;
  onCompose: (options: { pick: boolean; reel: boolean }) => void;
  /** Start a direct chat with this person. */
  onMessage?: (profile: Profile) => void;
}

type Tab = "posts" | "reels" | "saved" | "drafts" | "lives";

export function ProfilePage({
  me,
  idOrUsername,
  created,
  onOpenProfile,
  onOpenTag,
  onReport,
  onToast,
  onCompose,
  onMessage,
}: ProfilePageProps) {
  const [profile, setProfile] = useState<SocialProfile | null>(null);
  const [missing, setMissing] = useState(false);
  const [tab, setTab] = useState<Tab>("posts");
  const [editing, setEditing] = useState(false);
  const [following, setFollowing] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void apiRequest<SocialProfile>(`/api/users/${encodeURIComponent(idOrUsername)}/profile`, {}, "Failed to load the profile").then(
      (result) => {
        if (cancelled) return;

        if (result.ok) {
          setProfile(result.data);
        } else {
          setMissing(true);
        }
      },
    );

    return () => {
      cancelled = true;
    };
  }, [idOrUsername]);

  if (missing) {
    return <p className="py-16 text-center text-sm text-(--text-secondary)">{t("This profile isn't available")}</p>;
  }

  if (!profile) {
    return (
      <div className="flex justify-center py-16">
        <div aria-label={t("Loading")} className="h-7 w-7 animate-spin rounded-full border-2 border-(--border) border-t-(--primary)" />
      </div>
    );
  }

  const follow = async () => {
    const next = !profile.isFollowing;
    setFollowing(true);

    const result = await apiRequest<{ following: boolean; followerCount: number }>(
      `/api/users/${profile.id}/follow`,
      { method: "POST", body: JSON.stringify({ following: next }) },
      "Could not follow",
    );

    setFollowing(false);

    if (!result.ok) {
      onToast(result.message);
      return;
    }

    setProfile({ ...profile, isFollowing: result.data.following, followerCount: result.data.followerCount });
  };

  const query = (which: Tab) =>
    which === "saved" ? "feed=saved" : which === "drafts" ? "feed=drafts" : `userId=${profile.id}${which === "reels" ? "&reels=1" : ""}`;
  const tabs: Tab[] = profile.isMe ? ["posts", "reels", "lives", "saved", "drafts"] : ["posts", "reels", "lives"];
  const tabLabel: Record<Tab, string> = {
    posts: t("Posts"),
    reels: t("Reels"),
    saved: t("Saved"),
    drafts: t("Drafts"),
    lives: t("Live videos"),
  };
  const tabIcon: Record<Tab, LucideIcon> = { posts: Grid3x3, reels: Clapperboard, saved: Bookmark, drafts: FileText, lives: Radio };
  const unpublished = Boolean(created && (created.isDraft || created.scheduledFor));

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-2xl border border-(--border) bg-(--surface)" aria-label={profile.displayName}>
        <div
          className="h-32 bg-gradient-to-br from-(--primary) to-purple-700 bg-cover bg-center sm:h-44"
          style={profile.coverUrl ? { backgroundImage: `url("${profile.coverUrl}")` } : undefined}
          role={profile.coverUrl ? "img" : undefined}
          aria-label={profile.coverUrl ? t("Cover photo") : undefined}
        />
        <div className="px-4 pb-4">
          <div className="-mt-10 flex items-end gap-3">
            <div className="rounded-full ring-4 ring-(--surface)">
              <Avatar src={profile.avatarUrl ?? undefined} fallback={getInitial(profile.displayName)} size="xl" />
            </div>
            <div className="ml-auto flex gap-2 pb-1">
              {profile.isMe ? (
                <>
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="flex items-center gap-1.5 rounded-lg bg-(--surface-hover) px-3 py-1.5 text-sm font-medium text-(--text-primary)"
                  >
                    <Pencil aria-hidden="true" size={16} /> {t("Edit profile")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onCompose({ pick: true, reel: false })}
                    className="flex items-center gap-1.5 rounded-lg bg-(--primary) px-3 py-1.5 text-sm font-medium text-white"
                  >
                    <Plus aria-hidden="true" size={16} /> {t("New post")}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void follow()}
                    disabled={following}
                    aria-pressed={profile.isFollowing}
                    className={[
                      "flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm font-medium disabled:opacity-60",
                      profile.isFollowing ? "bg-(--surface-hover) text-(--text-primary)" : "bg-(--primary) text-white",
                    ].join(" ")}
                  >
                    {profile.isFollowing ? <UserCheck aria-hidden="true" size={16} /> : <UserPlus aria-hidden="true" size={16} />}
                    {profile.isFollowing ? t("Following") : profile.followsMe ? t("Follow back") : t("Follow")}
                  </button>
                  {onMessage && (
                    <button
                      type="button"
                      onClick={() => onMessage(profile)}
                      className="flex items-center gap-1.5 rounded-lg bg-(--surface-hover) px-3 py-1.5 text-sm font-medium text-(--text-primary)"
                    >
                      <MessageCircle aria-hidden="true" size={16} /> {t("Message")}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <h2 className="mt-2 text-xl font-bold text-(--text-primary)">{profile.displayName}</h2>
          <p className="text-sm text-(--text-muted)">
            @{profile.username}
            {profile.followsMe && !profile.isMe && <span className="ml-2 rounded bg-(--surface-hover) px-1.5 text-xs">{t("Follows you")}</span>}
          </p>
          {profile.bio && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-(--text-primary)">{profile.bio}</p>}

          <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {[
              [profile.postCount, tn(profile.postCount, "post", "posts")],
              [profile.friendCount, tn(profile.friendCount, "friend", "friends")],
              [profile.followerCount, tn(profile.followerCount, "follower", "followers")],
              [profile.followingCount, t("following")],
            ].map(([count, label]) => (
              <div key={String(label)} className="flex gap-1">
                <dt className="sr-only">{label}</dt>
                <dd>
                  <span className="font-semibold text-(--text-primary)">{formatCount(Number(count))}</span>{" "}
                  <span className="text-(--text-secondary)">{label}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <div role="tablist" aria-label={t("Profile sections")} className="flex gap-1 rounded-xl border border-(--border) bg-(--surface) p-1">
        {tabs.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            onClick={() => setTab(item)}
            className={[
              // Five tabs on a phone: the icon above a smaller label.
              "flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-medium max-sm:flex-col max-sm:gap-0.5 max-sm:text-[11px] max-sm:leading-tight",
              tab === item ? "bg-(--surface-active) text-(--text-primary)" : "text-(--text-secondary) hover:bg-(--surface-hover)",
            ].join(" ")}
          >
            {(() => {
              const Icon = tabIcon[item];
              return <Icon aria-hidden="true" size={16} />;
            })()}
            {tabLabel[item]}
          </button>
        ))}
      </div>

      {tab === "lives" ? (
        <LiveRecordings userId={profile.id} isMe={profile.isMe} />
      ) : (
        <PostGridPane
          key={query(tab)}
          me={me}
          query={query(tab)}
          created={
            !profile.isMe
              ? null
              : tab === "drafts"
                ? unpublished
                  ? created
                  : null
                : unpublished
                  ? null
                  : tab === "posts" || (tab === "reels" && created?.isReel)
                    ? created
                    : null
          }
          emptyText={
            tab === "saved"
              ? t("Posts you save show up here. Only you can see them.")
              : tab === "drafts"
                ? t("Drafts and scheduled posts show up here. Only you can see them.")
              : tab === "reels"
                ? t("No reels yet")
                : profile.isMe
                  ? t("You haven't posted yet")
                  : t("No posts to show")
          }
          onOpenProfile={onOpenProfile}
          onOpenTag={onOpenTag}
          onReport={onReport}
          onToast={onToast}
        />
      )}

      {editing && (
        <EditProfileDialog
          profile={profile}
          onClose={() => setEditing(false)}
          onSaved={(changes) => setProfile({ ...profile, ...changes })}
          onToast={onToast}
        />
      )}
    </div>
  );
}

/* ============================================================
 * EDIT: bio + cover photo
 * ============================================================ */

function EditProfileDialog({
  profile,
  onClose,
  onSaved,
  onToast,
}: {
  profile: SocialProfile;
  onClose: () => void;
  onSaved: (changes: Partial<SocialProfile>) => void;
  onToast: (message: string) => void;
}) {
  const [bio, setBio] = useState(profile.bio ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const saveBio = async () => {
    setBusy(true);
    setError(null);

    const result = await apiRequest("/api/profile", { method: "PATCH", body: JSON.stringify({ bio }) }, "Failed to update profile");

    setBusy(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    onSaved({ bio: bio.trim() || null });
    onToast(t("Profile updated"));
    onClose();
  };

  const uploadCover = async (file: File | undefined) => {
    if (!file) return;

    setBusy(true);
    setError(null);

    const photo = await shrinkPhoto(file);

    if (photo.size > 5 * 1024 * 1024) {
      setError(t("Cover photos can be at most 5 MB"));
      setBusy(false);
      return;
    }

    const body = new FormData();
    body.append("file", photo);

    try {
      const response = await fetch("/api/profile/cover", { method: "POST", body });
      const result = await response.json().catch(() => null);

      if (!response.ok || !result?.success) {
        setError(t(result?.message || "Failed to upload image"));
      } else {
        onSaved({ coverUrl: result.data.coverUrl });
      }
    } catch {
      setError(t("Failed to upload image"));
    }

    setBusy(false);
  };

  const removeCover = async () => {
    setBusy(true);
    const result = await apiRequest("/api/profile/cover", { method: "DELETE" }, "Failed to save image");
    setBusy(false);

    if (result.ok) onSaved({ coverUrl: null });
    else setError(result.message);
  };

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center bg-black/70 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={t("Edit profile")} className="w-full max-w-md space-y-4 rounded-2xl border border-(--border) bg-(--surface) p-4 shadow-2xl">
        <h2 className="text-base font-semibold text-(--text-primary)">{t("Edit profile")}</h2>

        <div className="space-y-2">
          <p className="text-sm font-medium text-(--text-primary)">{t("Cover photo")}</p>
          <div
            className="h-24 rounded-xl bg-gradient-to-br from-(--primary) to-purple-700 bg-cover bg-center"
            style={profile.coverUrl ? { backgroundImage: `url("${profile.coverUrl}")` } : undefined}
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg bg-(--surface-hover) px-3 py-1.5 text-sm text-(--text-primary)"
            >
              <ImageIcon aria-hidden="true" size={16} /> {profile.coverUrl ? t("Change cover") : t("Add cover")}
            </button>
            {profile.coverUrl && (
              <button type="button" disabled={busy} onClick={() => void removeCover()} className="rounded-lg px-3 py-1.5 text-sm text-red-400 hover:bg-(--surface-hover)">
                {t("Remove")}
              </button>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            aria-label={t("Cover photo")}
            className="sr-only"
            onChange={(event) => {
              void uploadCover(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </div>

        <label className="block space-y-1">
          <span className="text-sm font-medium text-(--text-primary)">{t("Bio")}</span>
          <textarea
            value={bio}
            maxLength={MAX_BIO_LENGTH}
            onChange={(event) => setBio(event.target.value)}
            rows={3}
            placeholder={t("Tell people a little about yourself")}
            className="w-full resize-none rounded-lg border border-(--border) bg-(--background) px-3 py-2 text-sm text-(--text-primary) outline-none focus:border-(--primary)"
          />
          <span className="block text-right text-xs text-(--text-muted)">
            {bio.length}/{MAX_BIO_LENGTH}
          </span>
        </label>

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-xl px-4 py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)">
            {t("Cancel")}
          </button>
          <button
            type="button"
            onClick={() => void saveBio()}
            disabled={busy}
            className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? t("Saving…") : t("Save")}
          </button>
        </div>
      </div>
    </div>
  );
}
