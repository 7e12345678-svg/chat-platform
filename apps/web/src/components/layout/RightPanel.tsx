"use client";

import { useId, useState } from "react";
import { ArrowLeft, ChevronRight, FileText, Film, Flag, Languages, Link2, Mic, Music, Palette, Pencil, UserCheck } from "lucide-react";

import { Avatar } from "@/components/ui/Avatar";
import type { MessageFile, UserPresence } from "@/components/layout/ChatArea";
import { formatAudioTime } from "@/components/chat/AudioPlayer";
import { formatFileSize } from "@/lib/chat/attachments";
import type { GroupMember } from "@/lib/chat/groups";
import {
  LANGUAGE_LABELS,
  TRANSLATE_LANGUAGES,
  type AutoTranslate,
  type TranslateLanguage,
} from "@/lib/chat/translate-shared";
import { isCompanion } from "@/lib/companion/shared";
import type { Relationship } from "@/lib/friends/friend-actions";
import { formatStatus, getInitial, type Profile } from "@/lib/profiles/profile";
import { getLocale, t } from "@/lib/i18n";

export type RightPanelConversation = {
  name: string;
  fallback?: string;
  kind?: "direct" | "group";
  otherUser?: Profile | null;
  memberCount?: number;
};

/** Photos and files shared in the conversation (newest first). */
export interface ConversationMedia {
  photos: { id: string; url: string }[];
  files: (MessageFile & { id: string })[];
}

export type FriendAction =
  | "add"
  | "accept"
  | "cancel"
  | "unfriend"
  | "block"
  | "unblock";

/** Online state and status line for one user. */
export interface UserStatus {
  online: boolean;
  text: string;
}

export interface RightPanelProps {
  conversation: RightPanelConversation | null;
  /** Direct conversations: the other person's presence. */
  presence?: UserPresence;
  currentUserPresence?: UserPresence;
  lastSeenText?: string;
  /** The signed-in user. */
  currentUser?: Profile | null;

  /* ---------- direct: friendship + block ---------- */
  relationship?: Relationship;
  onFriendAction?: (action: FriendAction) => Promise<string | void>;
  /** Report the other person. */
  onReportUser?: () => void;
  /** Story privacy towards the other person. */
  storyPrefs?: { muted: boolean; hidden: boolean };
  onStoryPref?: (pref: "mute" | "hide", value: boolean) => void;

  /* ---------- shared photos + files ---------- */
  media?: ConversationMedia;
  onOpenImage?: (messageId: string) => void;

  /* ---------- groups ---------- */
  /** Loaded member list, or undefined while loading. */
  members?: GroupMember[];
  getUserStatus?: (user: Profile) => UserStatus;
  onAddMembers?: () => void;
  onRemoveMember?: (userId: string) => Promise<string | void>;
  onLeaveGroup?: () => Promise<string | void>;
  onRenameGroup?: (name: string) => Promise<string | void>;

  /** Shown as a full screen (phones, tablets): a back button. */
  onClose?: () => void;

  /** Open the chat's theme picker (shared by everyone in it). */
  onOpenTheme?: () => void;

  /** Groups: open the invite link and its QR code. */
  onOpenInviteLink?: () => void;

  /**
   * My auto-translate in this chat (only for me). onChange turns
   * it on or changes it (a setting) or off (null), and resolves
   * to an error to show, or null.
   */
  autoTranslate?: {
    setting: AutoTranslate | null;
    onChange: (next: AutoTranslate | null) => Promise<string | null>;
  };
}

/** "Theme": the look everyone in this chat sees. */
function ThemeRow({ onOpenTheme }: { onOpenTheme?: () => void }) {
  if (!onOpenTheme) {
    return null;
  }

  return (
    <section className="border-b border-(--border) p-2">
      <button
        type="button"
        onClick={onOpenTheme}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left text-sm hover:bg-(--surface-hover)"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-(--primary)/15 text-(--primary)">
          <Palette aria-hidden="true" size={16} />
        </span>
        <span className="flex-1 font-medium">{t("Theme")}</span>
        <ChevronRight aria-hidden="true" size={16} className="text-(--text-muted)" />
      </button>
    </section>
  );
}

/** "Auto-translate": the others' messages in my language, for me only. */
function AutoTranslateSection({ autoTranslate }: { autoTranslate?: RightPanelProps["autoTranslate"] }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fromId = useId();
  const toId = useId();

  if (!autoTranslate) {
    return null;
  }

  const { setting, onChange } = autoTranslate;

  const save = async (next: AutoTranslate | null) => {
    setSaving(true);
    setError(null);
    const problem = await onChange(next);
    setSaving(false);
    setError(problem);
  };

  const selectClass =
    "min-w-0 flex-1 rounded-lg border border-(--border) bg-(--surface) px-2 py-1.5 text-sm text-(--text-primary) disabled:opacity-60";

  return (
    <section className="border-b border-(--border) p-2">
      <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2.5 text-sm hover:bg-(--surface-hover)">
        <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full bg-(--primary)/15 text-(--primary)">
          <Languages size={16} />
        </span>
        <span className="flex-1 font-medium">{t("Auto-translate")}</span>
        <input
          type="checkbox"
          checked={Boolean(setting)}
          disabled={saving}
          // On: into the language the app is in, from any language.
          onChange={(event) => void save(event.target.checked ? { from: null, to: getLocale() } : null)}
          className="accent-(--primary)"
        />
      </label>

      {setting && (
        <div className="space-y-2 px-2 pb-2">
          <div className="flex items-center gap-3">
            <label htmlFor={fromId} className="w-10 text-xs text-(--text-secondary)">
              {t("From")}
            </label>
            <select
              id={fromId}
              value={setting.from ?? ""}
              disabled={saving}
              onChange={(event) =>
                void save({ from: event.target.value ? (event.target.value as TranslateLanguage) : null, to: setting.to })
              }
              className={selectClass}
            >
              <option value="">{t("Any language")}</option>
              {TRANSLATE_LANGUAGES.filter((language) => language !== setting.to).map((language) => (
                <option key={language} value={language}>
                  {LANGUAGE_LABELS[language]}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3">
            <label htmlFor={toId} className="w-10 text-xs text-(--text-secondary)">
              {t("To")}
            </label>
            <select
              id={toId}
              value={setting.to}
              disabled={saving}
              onChange={(event) => {
                const to = event.target.value as TranslateLanguage;
                void save({ from: setting.from === to ? null : setting.from, to });
              }}
              className={selectClass}
            >
              {TRANSLATE_LANGUAGES.map((language) => (
                <option key={language} value={language}>
                  {LANGUAGE_LABELS[language]}
                </option>
              ))}
            </select>
          </div>

          <p className="text-xs text-(--text-muted)">
            {t("Messages from others show in {language}. Only you see this.", { language: LANGUAGE_LABELS[setting.to] })}
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="px-2 pb-2 text-xs text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}

function PresenceText({
  presence,
  lastSeenText,
  className,
}: {
  presence?: UserPresence;
  lastSeenText?: string;
  className: string;
}) {
  const isOnline = presence?.status === "online";

  return (
    <p
      className={`${className} ${
        isOnline ? "text-(--success)" : "text-(--text-muted)"
      }`}
    >
      {isOnline ? t("Online") : lastSeenText ?? t("Offline")}
    </p>
  );
}

export function RightPanel(props: RightPanelProps) {
  const { conversation } = props;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b border-(--border) px-4">
        {props.onClose && (
          <button
            type="button"
            onClick={props.onClose}
            aria-label={t("Close conversation info")}
            className="-ml-2 flex h-9 w-9 items-center justify-center rounded-lg text-(--text-secondary) hover:bg-(--surface-hover) hover:text-(--text-primary)"
          >
            <ArrowLeft aria-hidden="true" size={20} />
          </button>
        )}
        <h2 className="text-sm font-semibold">{t("Conversation Info")}</h2>
      </header>

      {!conversation ? (
        <div className="flex flex-1 items-center justify-center p-6 text-center">
          <p className="text-sm text-(--text-muted)">
            {t("Select a conversation to see its details.")}
          </p>
        </div>
      ) : conversation.kind === "group" ? (
        <GroupInfo {...props} conversation={conversation} />
      ) : (
        <DirectInfo {...props} conversation={conversation} />
      )}
    </div>
  );
}

/* ============================================================
 * DIRECT CONVERSATION
 * ============================================================ */

function DirectInfo({
  conversation,
  presence,
  currentUserPresence,
  lastSeenText,
  currentUser,
  relationship,
  onFriendAction,
  onReportUser,
  storyPrefs,
  onStoryPref,
  media,
  onOpenImage,
  onOpenTheme,
  autoTranslate,
}: RightPanelProps & { conversation: RightPanelConversation }) {
  const otherUser = conversation.otherUser ?? null;
  const title = otherUser?.displayName ?? conversation.name;
  const isRemoteOnline = presence?.status === "online";
  // Not somebody who is online, a friend or has stories.
  const isAi = isCompanion(otherUser?.id);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <section className="flex flex-col items-center border-b border-(--border) px-4 py-6">
        <Avatar
          src={otherUser?.avatarUrl ?? undefined}
          alt={title}
          fallback={conversation.fallback ?? getInitial(title)}
          size="xl"
          online={isRemoteOnline}
        />

        <h3 className="mt-3 text-base font-semibold">{title}</h3>

        {otherUser && (
          <p className="text-xs text-(--text-muted)">@{otherUser.username}</p>
        )}

        {otherUser?.status && (
          <p className="mt-1 rounded-full bg-(--surface-hover) px-3 py-1 text-xs text-(--text-secondary)">
            {formatStatus(otherUser.status)}
          </p>
        )}

        {isAi ? (
          <>
            <p className="mt-1 text-xs text-(--text-secondary)">{t("AI · not a person")}</p>
            <p className="mt-3 text-center text-xs text-(--text-muted)">
              {t("Claude, an AI by Anthropic, writes the answers. They can be wrong.")}
            </p>
          </>
        ) : (
          <PresenceText
            presence={presence}
            lastSeenText={lastSeenText}
            className="mt-1 text-xs"
          />
        )}
      </section>

      <ThemeRow onOpenTheme={onOpenTheme} />
      <AutoTranslateSection autoTranslate={autoTranslate} />

      {otherUser && !isAi && (
        <section className="p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
              {t("Members")}
            </h3>
            <span className="text-xs text-(--text-muted)">2</span>
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-3 rounded-lg p-2">
              <Avatar
                src={otherUser.avatarUrl ?? undefined}
                alt={otherUser.displayName}
                fallback={getInitial(otherUser.displayName)}
                size="sm"
                online={isRemoteOnline}
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">
                  {otherUser.displayName}
                </p>
                <PresenceText
                  presence={presence}
                  lastSeenText={lastSeenText}
                  className="text-xs"
                />
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-lg p-2">
              <Avatar
                src={currentUser?.avatarUrl ?? undefined}
                alt={t("You")}
                fallback={getInitial(currentUser?.displayName ?? t("You"))}
                size="sm"
                online={currentUserPresence?.status === "online"}
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{t("You")}</p>
                <PresenceText presence={currentUserPresence} className="text-xs" />
              </div>
            </div>
          </div>
        </section>
      )}

      {media && !isAi && <MediaSection media={media} onOpenImage={onOpenImage} />}

      {otherUser && relationship && onFriendAction && (
        <DirectActions
          name={otherUser.displayName}
          relationship={relationship}
          onFriendAction={onFriendAction}
          canBefriend={!isAi}
        />
      )}

      {otherUser && (onReportUser || onStoryPref) && (
        <section className="space-y-1 border-t border-(--border) p-4">
          {onStoryPref && storyPrefs && !isAi && (
            <>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm text-(--text-primary) hover:bg-(--surface-hover)">
                {t("Mute their stories")}
                <input
                  type="checkbox"
                  checked={storyPrefs.muted}
                  onChange={(event) => onStoryPref("mute", event.target.checked)}
                  className="accent-(--primary)"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm text-(--text-primary) hover:bg-(--surface-hover)">
                {t("Hide my stories from them")}
                <input
                  type="checkbox"
                  checked={storyPrefs.hidden}
                  onChange={(event) => onStoryPref("hide", event.target.checked)}
                  className="accent-(--primary)"
                />
              </label>
            </>
          )}

          {onReportUser && (
            <button
              type="button"
              onClick={onReportUser}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-red-400 transition hover:bg-red-500/10"
            >
              <Flag aria-hidden="true" size={16} /> {t("Report {name}", { name: otherUser.displayName })}
            </button>
          )}
        </section>
      )}
    </div>
  );
}

/** Add friend / accept / unfriend and block / unblock. */
function DirectActions({
  name,
  relationship,
  onFriendAction,
  canBefriend,
}: {
  name: string;
  relationship: Relationship;
  onFriendAction: (action: FriendAction) => Promise<string | void>;
  canBefriend: boolean;
}) {
  const [busy, setBusy] = useState<FriendAction | null>(null);
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: FriendAction) => {
    if (busy) {
      return;
    }

    setBusy(action);
    setError(null);

    const message = await onFriendAction(action);

    setBusy(null);
    setConfirmingBlock(false);

    if (message) {
      setError(message);
    }
  };

  const button = (
    action: FriendAction,
    label: string,
    style: "primary" | "plain" | "danger" = "plain",
  ) => (
    <button
      type="button"
      onClick={() => void run(action)}
      disabled={Boolean(busy)}
      className={`w-full rounded-lg px-3 py-2 text-left text-sm transition disabled:opacity-50 ${
        style === "primary"
          ? "bg-(--primary) font-medium text-white hover:brightness-110"
          : style === "danger"
            ? "text-red-400 hover:bg-red-500/10"
            : "text-(--text-primary) hover:bg-(--surface-hover)"
      }`}
    >
      {busy === action ? "…" : label}
    </button>
  );

  return (
    <section className="space-y-1 border-t border-(--border) p-4">
      {relationship.kind === "none" && canBefriend && button("add", t("Add friend"), "primary")}
      {relationship.kind === "incoming" && button("accept", t("Accept friend request"), "primary")}
      {relationship.kind === "outgoing" && button("cancel", t("Cancel friend request"))}
      {relationship.kind === "friend" && (
        <>
          <p className="flex items-center gap-1 px-3 pb-1 text-xs text-(--success)"><UserCheck aria-hidden="true" size={14} /> {t("Friends")}</p>
          {button("unfriend", t("Unfriend"))}
        </>
      )}

      {relationship.kind === "blocked" ? (
        <>
          <p className="px-3 pb-1 text-xs text-(--text-muted)">
            {t("You blocked {name}. Neither of you can send messages here.", { name })}
          </p>
          {button("unblock", t("Unblock"))}
        </>
      ) : confirmingBlock ? (
        <div className="space-y-2 rounded-lg bg-red-500/10 p-3">
          <p className="text-xs text-(--text-secondary)">
            {t("Block {name}? They won’t be able to message you or add you to groups.", { name })}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void run("block")}
              disabled={Boolean(busy)}
              className="rounded-lg bg-red-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            >
              {busy === "block" ? "…" : t("Block")}
            </button>
            <button
              type="button"
              onClick={() => setConfirmingBlock(false)}
              disabled={Boolean(busy)}
              className="rounded-lg px-3 py-1.5 text-xs text-(--text-secondary) hover:bg-(--surface-hover)"
            >
              {t("Cancel")}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirmingBlock(true)}
          disabled={Boolean(busy)}
          className="w-full rounded-lg px-3 py-2 text-left text-sm text-red-400 transition hover:bg-red-500/10 disabled:opacity-50"
        >
          {t("Block {name}", { name })}
        </button>
      )}

      {error && (
        <p role="alert" className="px-3 pt-1 text-xs text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}

/* ============================================================
 * GROUP
 * ============================================================ */

function GroupInfo({
  conversation,
  currentUser,
  members,
  getUserStatus,
  onAddMembers,
  onRemoveMember,
  onLeaveGroup,
  onRenameGroup,
  media,
  onOpenImage,
  onOpenTheme,
  onOpenInviteLink,
  autoTranslate,
}: RightPanelProps & { conversation: RightPanelConversation }) {
  const [isRenaming, setIsRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(conversation.name);
  const [confirmingRemoveId, setConfirmingRemoveId] = useState<string | null>(null);
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isOwner = Boolean(
    currentUser &&
      members?.some(
        (member) => member.user.id === currentUser.id && member.role === "owner",
      ),
  );

  const memberCount = members?.length ?? conversation.memberCount ?? 0;
  const onlineCount =
    members?.filter((member) => getUserStatus?.(member.user).online).length ?? 0;

  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setError(null);

    try {
      const message = await action();

      if (message) {
        setError(message);
        return false;
      }

      return true;
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (event: React.FormEvent) => {
    event.preventDefault();

    const name = nameDraft.trim();

    if (!name || !onRenameGroup) {
      return;
    }

    if (name === conversation.name) {
      setIsRenaming(false);
      return;
    }

    if (await run(() => onRenameGroup(name))) {
      setIsRenaming(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {/* PROFILE */}
      <section className="flex flex-col items-center border-b border-(--border) px-4 py-6">
        <Avatar
          alt={conversation.name}
          fallback={conversation.fallback ?? getInitial(conversation.name)}
          size="xl"
        />

        {isRenaming ? (
          <form onSubmit={handleRename} className="mt-3 flex w-full gap-2">
            <label htmlFor="group-name-input" className="sr-only">
              {t("Group name")}
            </label>
            <input
              id="group-name-input"
              value={nameDraft}
              maxLength={50}
              autoFocus
              onChange={(event) => setNameDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setIsRenaming(false);
                  setNameDraft(conversation.name);
                }
              }}
              className="h-9 min-w-0 flex-1 rounded-lg border border-(--border) bg-(--background) px-3 text-sm outline-none focus:border-(--primary)"
            />
            <button
              type="submit"
              disabled={busy || !nameDraft.trim()}
              className="rounded-lg bg-(--primary) px-3 text-sm font-medium text-white disabled:opacity-50"
            >
              {t("Save")}
            </button>
          </form>
        ) : (
          <div className="mt-3 flex items-center gap-1.5">
            <h3 className="text-base font-semibold">{conversation.name}</h3>
            {onRenameGroup && (
              <button
                type="button"
                aria-label={t("Rename group")}
                onClick={() => {
                  setNameDraft(conversation.name);
                  setIsRenaming(true);
                }}
                className="rounded-md px-1.5 py-0.5 text-xs text-(--text-muted) hover:bg-(--surface-hover) hover:text-(--text-primary)"
              >
                <Pencil aria-hidden="true" size={13} />
              </button>
            )}
          </div>
        )}

        <p className="mt-1 text-xs text-(--text-muted)">
          {memberCount} members{onlineCount > 0 ? ` · ${onlineCount} online` : ""}
        </p>
      </section>

      <ThemeRow onOpenTheme={onOpenTheme} />
      <AutoTranslateSection autoTranslate={autoTranslate} />

      {onOpenInviteLink && (
        <section className="border-b border-(--border) p-2">
          <button
            type="button"
            onClick={onOpenInviteLink}
            className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left text-sm hover:bg-(--surface-hover)"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-(--primary)/15 text-(--primary)">
              <Link2 aria-hidden="true" size={16} />
            </span>
            <span className="flex-1 font-medium">{t("Invite link")}</span>
            <ChevronRight aria-hidden="true" size={16} className="text-(--text-muted)" />
          </button>
        </section>
      )}

      {/* MEMBERS */}
      <section className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
            {t("Members")}
          </h3>

          <div className="flex items-center gap-2">
            <span className="text-xs text-(--text-muted)">{memberCount}</span>
            {onAddMembers && (
              <button
                type="button"
                onClick={onAddMembers}
                className="rounded-md px-2 py-1 text-xs font-medium text-(--primary) hover:bg-(--surface-hover)"
              >
                + Add
              </button>
            )}
          </div>
        </div>

        {error && (
          <p role="alert" className="mb-2 text-xs text-red-400">
            {error}
          </p>
        )}

        {!members ? (
          <p className="px-2 text-xs text-(--text-muted)">{t("Loading members…")}</p>
        ) : (
          <ul className="space-y-1">
            {members.map((member) => {
              const isMe = member.user.id === currentUser?.id;
              const status = getUserStatus?.(member.user);
              const canRemove = isOwner && !isMe && onRemoveMember;

              return (
                <li
                  key={member.user.id}
                  className="flex items-center gap-3 rounded-lg p-2"
                >
                  <Avatar
                    src={member.user.avatarUrl ?? undefined}
                    alt={member.user.displayName}
                    fallback={getInitial(member.user.displayName)}
                    size="sm"
                    online={status?.online}
                  />

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {member.user.displayName}
                      {isMe && (
                        <span className="font-normal text-(--text-muted)"> (you)</span>
                      )}
                    </p>
                    <p
                      className={`truncate text-xs ${
                        status?.online ? "text-(--success)" : "text-(--text-muted)"
                      }`}
                    >
                      {status?.text ?? `@${member.user.username}`}
                    </p>
                  </div>

                  {member.role === "owner" && (
                    <span className="rounded-full bg-(--primary)/15 px-2 py-0.5 text-[10px] font-medium text-(--primary)">
                      {t("Owner")}
                    </span>
                  )}

                  {canRemove &&
                    (confirmingRemoveId === member.user.id ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          if (await run(() => onRemoveMember(member.user.id))) {
                            setConfirmingRemoveId(null);
                          }
                        }}
                        className="rounded-md bg-red-500/15 px-2 py-1 text-xs font-medium text-red-400 disabled:opacity-50"
                      >
                        {t("Confirm")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Remove ${member.user.displayName}`}
                        onClick={() => setConfirmingRemoveId(member.user.id)}
                        className="rounded-md px-2 py-1 text-xs text-(--text-muted) hover:bg-red-500/10 hover:text-red-400"
                      >
                        {t("Remove")}
                      </button>
                    ))}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* LEAVE */}
      {media && <MediaSection media={media} onOpenImage={onOpenImage} />}

      {onLeaveGroup && (
        <section className="border-t border-(--border) p-4">
          {confirmingLeave ? (
            <div className="space-y-2">
              <p className="text-xs text-(--text-secondary)">
                {t("Leave this group? You will stop receiving its messages.")}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(onLeaveGroup)}
                  className="flex-1 rounded-lg bg-red-500/15 py-2 text-sm font-medium text-red-400 disabled:opacity-50"
                >
                  {t("Leave")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmingLeave(false)}
                  className="flex-1 rounded-lg py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
                >
                  {t("Cancel")}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingLeave(true)}
              className="w-full rounded-lg py-2 text-sm font-medium text-red-400 transition-colors hover:bg-red-500/10"
            >
              {t("Leave group")}
            </button>
          )}
        </section>
      )}
    </div>
  );
}

/* ============================================================
 * SHARED MEDIA
 * ============================================================ */

const PHOTO_PREVIEW_COUNT = 9;

function MediaSection({
  media,
  onOpenImage,
}: {
  media: ConversationMedia;
  onOpenImage?: (messageId: string) => void;
}) {
  const [tab, setTab] = useState<"photos" | "files">("photos");
  const [showAllPhotos, setShowAllPhotos] = useState(false);

  const photos = showAllPhotos ? media.photos : media.photos.slice(0, PHOTO_PREVIEW_COUNT);

  return (
    <section className="border-t border-(--border) p-4">
      <div role="tablist" aria-label={t("Shared media")} className="mb-3 flex gap-1">
        {(
          [
            ["photos", `Photos (${media.photos.length})`],
            ["files", `Files (${media.files.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === id
                ? "bg-(--surface-active) text-(--text-primary)"
                : "text-(--text-secondary) hover:bg-(--surface-hover)"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "photos" &&
        (media.photos.length === 0 ? (
          <p className="text-xs text-(--text-muted)">{t("No photos yet.")}</p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              {photos.map((photo) => (
                <button
                  key={photo.id}
                  type="button"
                  onClick={() => onOpenImage?.(photo.id)}
                  aria-label={t("Open photo")}
                  className="aspect-square overflow-hidden rounded-lg bg-(--surface-hover)"
                >
                  {/* Signed URL of a user upload. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.url}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform hover:scale-105"
                  />
                </button>
              ))}
            </div>

            {media.photos.length > PHOTO_PREVIEW_COUNT && (
              <button
                type="button"
                onClick={() => setShowAllPhotos((value) => !value)}
                className="mt-2 w-full rounded-lg py-1.5 text-xs text-(--text-secondary) hover:bg-(--surface-hover)"
              >
                {showAllPhotos ? t("Show less") : t("Show all {n}", { n: media.photos.length })}
              </button>
            )}
          </>
        ))}

      {tab === "files" &&
        (media.files.length === 0 ? (
          <p className="text-xs text-(--text-muted)">{t("No files yet.")}</p>
        ) : (
          <ul className="space-y-1">
            {media.files.map((file) => {
              const isVoice = file.voiceDurationMs != null;

              return (
                <li key={file.id}>
                  <a
                    href={file.url ?? undefined}
                    download={file.name}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-3 rounded-lg p-2 transition-colors hover:bg-(--surface-hover)"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-(--primary)/15 text-(--primary)"
                    >
                      {isVoice ? (
                        <Mic aria-hidden="true" size={16} />
                      ) : file.type.startsWith("audio/") ? (
                        <Music aria-hidden="true" size={16} />
                      ) : file.type.startsWith("video/") ? (
                        <Film aria-hidden="true" size={16} />
                      ) : (
                        <FileText aria-hidden="true" size={16} />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-(--text-primary)">
                        {isVoice ? t("Voice message") : file.name}
                      </span>
                      <span className="block text-xs text-(--text-muted)">
                        {isVoice
                          ? formatAudioTime((file.voiceDurationMs ?? 0) / 1000)
                          : formatFileSize(file.size)}
                      </span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        ))}
    </section>
  );
}
