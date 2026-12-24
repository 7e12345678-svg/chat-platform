"use client";

import { ArrowDown, ArrowLeft, Ban, Check, CheckCheck, ChevronDown, ChevronUp, CircleAlert, Clock, FileText, Flag, Forward, Heart, ImagePlus, Languages, MessageCircle, Pencil, Phone, Pin, Reply, Search, Star, Trash2, Video, X } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Avatar } from "@/components/ui/Avatar";
import { attempt } from "@/lib/attempt";
import { LocationCard } from "@/components/chat/LocationCard";
import type { MessageLocation } from "@/lib/chat/location";
import { formatFileSize } from "@/lib/chat/attachments";
import {
  MessageComposer,
  type MentionCandidate,
} from "@/components/layout/MessageComposer";
import { AudioPlayer } from "@/components/chat/AudioPlayer";
import { splitMentions } from "@/lib/chat/mentions";
import { parseFormatting, type FormatNode } from "@/lib/chat/format";
import { findFirstUrl } from "@/lib/chat/format";
import { describeMessageForPreview, isPendingMessage } from "@/lib/chat/messages";
import { isGifImageUrl, type ApiPoll, type PollInput } from "@/lib/chat/rich";
import { describeCall, type CallInfo } from "@/lib/calls/call-info";
import { chatThemeStyle, describeThemeEvent, type ChatEvent, type ChatTheme } from "@/lib/chat/chat-themes";
import { describeStoryRef, type ApiStoryRef } from "@/lib/chat/story-ref";
import { STORY_BACKGROUND_CLASSES } from "@/components/stories/storyStyles";
import type { StoryBackground } from "@/lib/stories";
import { LinkPreviewCard } from "@/components/chat/LinkPreviewCard";
import { SharedPostCard } from "@/components/feed/SharedPostCard";
import { postIdFromLink } from "@/lib/posts-shared";
import { PollCard } from "@/components/chat/PollCard";
import { withMyReactions, type MyReaction, type ReactionSummary } from "@/lib/chat/reactions-shared";
import { subscribeToReactions } from "@/lib/chat/realtime";
import { t, tn } from "@/lib/i18n";
import { rememberTranslateLanguage, requestTranslation, translateMenuLanguages } from "@/lib/chat/translate-client";
import { LANGUAGE_LABELS, type AutoTranslate, type TranslateLanguage } from "@/lib/chat/translate-shared";
import { useAutoTranslations, type AutoTranslation } from "@/lib/chat/useAutoTranslate";
import { useScheduledMessages } from "@/lib/chat/useScheduledMessages";
import { ScheduledMessagesBar } from "@/components/chat/ScheduledMessagesBar";

/* ============================================================
   TYPES
   ============================================================ */

/**
 * តំណាងឱ្យសារមួយ។
 */
export interface MessageReply {
  id: string;
  sender: "me" | "other";
  senderId?: string;
  text: string;
}

export interface MessageFile {
  name: string;
  size: number;
  type: string;
  /** Signed download URL (null if it could not be created). */
  url: string | null;
  /** Set for recorded voice messages. */
  voiceDurationMs?: number | null;
}

export interface Message {
  id: string;
  sender: "me" | "other";

  /** Sender's user id (used to show names in groups). */
  senderId?: string;
  text: string;
  time: string;

  /** ISO timestamp, used to sort conversations by activity. */
  createdAt?: string;

  imageUrl?: string | null;

  /** Document / audio / video attachment. */
  file?: MessageFile | null;

  /** Deleted for everyone: shown as "message deleted". */
  deleted?: boolean;

  /** Copied from another conversation ("Forwarded"). */
  forwarded?: boolean;

  /** ISO time it was pinned, or null/undefined. */
  pinnedAt?: string | null;

  /** User ids @mentioned in the text. */
  mentions?: string[];

  /** Big emoji sticker, shown without a bubble. */
  sticker?: string | null;

  /** Tenor GIF URL. */
  gifUrl?: string | null;

  /** Poll (group chats). undefined = not loaded yet. */
  poll?: ApiPoll | null;

  /** Preview text for stickers, GIFs and polls. */
  summary?: string;

  /** Shared point on the map. */
  location?: MessageLocation;

  /** Call history ("📞 Voice call · 2m"). */
  callInfo?: CallInfo;
  /** A line about the chat itself ("Dara changed the theme"). */
  event?: ChatEvent;
  /** Reply / reaction to a story. */
  storyRef?: ApiStoryRef;

  /** sending / waiting (for a connection) / failed: shown before the server saved it. */
  status?: "sending" | "waiting" | "failed" | "sent" | "delivered" | "read";

  replyTo?: MessageReply;
  
}

// ============================================================
// វត្តមានអ្នកប្រើ
// តំណាងឱ្យស្ថានភាពអនឡាញ/ក្រៅបណ្តាញរបស់សមាជិកក្នុងការសន្ទនា។
// ============================================================
export interface UserPresence {
  status: "online" | "offline";
  lastSeen?: string;
  lastSeenAt?: number;
}

/** "Translate" on a message: `source` is the text it was asked for, `to` the language. */
type MessageTranslation =
  | { state: "loading"; source: string; to: TranslateLanguage }
  | { state: "shown" | "hidden"; source: string; to: TranslateLanguage; text: string }
  | { state: "error"; source: string; to: TranslateLanguage; message: string };

/**
 * Props ដែលទទួលបានពីទំព័រមេ។
 */
export interface ChatAreaProps {
  conversationId: string;
  /** ឈ្មោះការសន្ទនាដែលបានជ្រើស (ពី API)។ */
  conversationName?: string;
  /** អក្សរសម្រាប់ avatar។ */
  conversationFallback?: string;
  /** រូប avatar (ការសន្ទនា 1:1៖ រូបរបស់ម្នាក់ទៀត)។ */
  conversationAvatarUrl?: string | null;
  /**
   * អត្ថបទស្ថានភាពនៅក្រោមឈ្មោះ (ឧ. "កំពុងអនឡាញ",
   * "3 សមាជិក · 1 អនឡាញ")។ បើគ្មាន ប្រើ presence។
   */
  statusText?: string;
  /** ការសន្ទនាជាក្រុម៖ បង្ហាញឈ្មោះអ្នកផ្ញើលើសារ។ */
  isGroup?: boolean;
  /** ចាប់ផ្តើមការហៅ (1:1 ប៉ុណ្ណោះ)។ បើគ្មាន លាក់ប៊ូតុង។ */
  onStartCall?: (video: boolean) => void;
  /** ⋮: the chat's info (members, photos, block…) where it isn't on screen. */
  onOpenInfo?: () => void;
  /** The chat's look, shared by its members (null = normal). */
  theme?: ChatTheme | null;
  /** ឈ្មោះ/រូបអ្នកផ្ញើ តាម user id (សម្រាប់ក្រុម)។ */
  senderProfiles?: Record<
    string,
    { displayName: string; avatarUrl: string | null }
  >;
  messages: Message[];

  /* ---------- voice, pins, forward, mentions, media ---------- */
  currentUserId?: string;
  currentUsername?: string;
  /** Members who can be @mentioned (may include me; filtered). */
  mentionCandidates?: MentionCandidate[];
  onSendVoice?: (file: File, durationMs: number, replyTo?: MessageReply) => void;
  onPinMessage?: (messageId: string, pinned: boolean) => void;
  onForwardMessage?: (message: Message) => void;
  /** Open the full-screen photo viewer at this message. */
  onOpenImage?: (messageId: string) => void;
  /** Open a post shared in the chat (in the feed). */
  onOpenPost?: (postId: string) => void;
  /** Groups: who has read up to my latest message. */
  seenBy?: { messageId: string; names: string[]; total: number } | null;
  onError?: (message: string) => void;
  /** Pauses of the app so far (locked phone, lost connection): reactions may have been missed. */
  pauses?: number;

  /* ---------- rich messages ---------- */
  onSendSticker?: (sticker: string) => void;
  onSendGif?: (url: string) => void;
  /** Send one of my own GIFs. */
  onSendMyGif?: (gif: { id: string; url: string }) => void;
  /** Keep a GIF made in the GIF maker (and send it when `send`). */
  onSaveGif?: (gif: Blob, send: boolean) => Promise<string | null>;
  /** Add a GIF someone sent to my own GIFs. */
  onSaveGifFromMessage?: (message: Message) => void;
  /** Send my current location (resolves to an error or null). */
  onSendLocation?: (location: MessageLocation) => Promise<string | null>;
  /** Photos and files can be attached (default). */
  canAttach?: boolean;
  /** Groups only. Resolves to an error message or null. */
  onCreatePoll?: (input: PollInput) => Promise<string | null>;
  onVotePoll?: (messageId: string, pollId: string, optionIds: string[]) => Promise<void>;
  onClosePoll?: (messageId: string, pollId: string) => Promise<void>;
  /** I own this group (may close any poll). */
  isGroupOwner?: boolean;

  /* ---------- group calls ---------- */
  /** Start (or join the running) group call. */
  onStartGroupCall?: (video: boolean) => void;
  /** Join the group call of a call message. */
  onJoinGroupCall?: (callId: string, video: boolean) => void;
  /** The group call I'm in right now (hides its Join button). */
  activeGroupCallId?: string | null;

  /* ---------- history ---------- */
  /** Older messages can be loaded (scroll to the top). */
  hasOlderMessages?: boolean;
  isLoadingOlder?: boolean;
  onLoadOlder?: () => void;
  /** Pinned messages from the server, including ones not loaded yet. */
  serverPinnedMessages?: Message[];
  /** Load history until this message is present. Resolves true if found. */
  onJumpToMessage?: (messageId: string) => Promise<boolean>;
  /** Scroll to this message once (search result / starred). */
  focusMessageId?: string | null;
  onFocusHandled?: () => void;

  /* ---------- starred + reports ---------- */
  starredMessageIds?: Set<string>;
  onStarMessage?: (messageId: string, starred: boolean) => void;
  onReportMessage?: (message: Message) => void;
  /** Offer "Translate" (into the five languages) on text messages. */
  canTranslate?: boolean;
  /** My auto-translate for this chat: the others' messages show in `to`. */
  autoTranslate?: AutoTranslate | null;
  /** Text can be scheduled to send later (not in the AI chat). */
  canSchedule?: boolean;

  isTyping?: boolean;
  onBack?: () => void;
  // ============================================================
// វត្តមានអ្នកប្រើ
// ស្ថានភាពអនឡាញ/ក្រៅបណ្តាញបច្ចុប្បន្នរបស់ការសន្ទនា។
// ============================================================
presence?: UserPresence;

  /**
   * ផ្ញើសារទៅទំព័រមេ។
   *
   * ទំព័រមេគ្រប់គ្រងស្ថានភាពសារ។
   */
 onSendMessage: (
  text: string,
  replyTo?: MessageReply,
  file?:File,
) => void;

/** Send a message that failed again (by its local id). */
onRetryMessage?: (messageId: string) => void;

/** First page not loaded yet: show placeholders, not "no messages". */
isLoadingMessages?: boolean;

onEditMessage: (
  messageId: string,
  text: string,
) => void;

onDeleteMessage: (
  messageId: string,
) => void;

onSelectFile?: (file: File) => void;

  /**
   * ផ្ញើស្ថានភាពកំពុងវាយទៅទំព័រមេ។
   */
  onTypingChange: (isTyping: boolean) => void;
}


/* ============================================================
   REACTIONS API
   ============================================================ */

/**
 * ទាញយកប្រតិកម្មទាំងអស់នៃការសន្ទនាមួយ ក្នុង request តែមួយ។
 *
 * មិនហៅ setState ទេ៖ អ្នកហៅជាអ្នកសម្រេចថាតើលទ្ធផល
 * នៅតែត្រូវការឬអត់ (ការពារ race ពេលប្តូរការសន្ទនា)។
 */
async function fetchConversationReactions(
  conversationId: string,
): Promise<Record<string, ReactionSummary[]> | null> {
  try {
    const response = await fetch(
      `/api/conversations/${encodeURIComponent(
        conversationId,
      )}/reactions`,
      {
        method: "GET",
        cache: "no-store",
      },
    );

    if (!response.ok) {
      return null;
    }

    const result = await response.json();

    if (!result.success) {
      return null;
    }

    return result.data && typeof result.data === "object"
      ? result.data
      : {};
  } catch (error) {
    console.error(
      "Failed to load conversation reactions:",
      error,
    );

    return null;
  }
}


/** Short text for a reply preview (attachments have no text). */
// Tallest message menu (10 items) and the smallest it may shrink
// to before scrolling; gap between the ⋯ button and the menu.
const MESSAGE_MENU_HEIGHT = 380;
const MIN_MENU_HEIGHT = 160;
const MENU_GAP = 44;

function describeForReply(message: Message): string {
  return describeMessageForPreview(message);
}

/** Under the message text: my translation of it, or why there is none. */
function TranslationNote({ translation, isMine }: { translation: MessageTranslation | null; isMine: boolean }) {
  if (!translation || translation.state === "hidden") return null;

  const muted = isMine ? "text-white/70" : "text-(--text-secondary)";

  if (translation.state === "loading") {
    return (
      <p role="status" className={`mt-1.5 text-xs italic ${muted}`}>
        {t("Translating…")}
      </p>
    );
  }

  if (translation.state === "error") {
    return (
      <p role="alert" className={`mt-1.5 text-xs ${isMine ? "text-white/80" : "text-red-400"}`}>
        {translation.message}
      </p>
    );
  }

  return (
    <div className={`mt-1.5 border-t pt-1.5 ${isMine ? "border-white/25" : "border-(--border)"}`}>
      <p className={`mb-0.5 text-[11px] font-medium ${muted}`}>
        <span>{t("Translation")}</span> · {LANGUAGE_LABELS[translation.to]}
      </p>
      <p className="whitespace-pre-wrap break-words text-sm leading-5">{translation.text}</p>
    </div>
  );
}

/** Under an auto-translated message: that it is one, and the way to the original. */
function AutoTranslationLine({
  translation,
  showingOriginal,
  onToggle,
  isMine,
}: {
  translation: AutoTranslation | null;
  showingOriginal: boolean;
  onToggle: () => void;
  isMine: boolean;
}) {
  if (!translation) return null;

  const muted = isMine ? "text-white/70" : "text-(--text-muted)";

  if (translation.state === "translating") {
    return <p className={`mt-1 text-[11px] italic ${muted}`}>{t("Translating…")}</p>;
  }

  return (
    <p className={`mt-1 text-[11px] ${muted}`}>
      {!showingOriginal && <>{t("Translated")} · </>}
      <button type="button" onClick={onToggle} className="font-medium underline-offset-2 hover:underline">
        {showingOriginal ? t("See translation") : t("See original")}
      </button>
    </p>
  );
}

/** Message text with @mentions highlighted (known members only). */
function MessageText({
  text,
  isMine,
  knownUsernames,
  myUsername,
}: {
  text: string;
  isMine: boolean;
  knownUsernames: Set<string>;
  myUsername?: string;
}) {
  const renderText = (value: string, keyPrefix: string) => {
    const parts = knownUsernames.size > 0 ? splitMentions(value) : [{ text: value }];

    return parts.map((part, index) =>
      part.username && knownUsernames.has(part.username) ? (
        <span
          key={`${keyPrefix}-${index}`}
          className={[
            "rounded px-0.5 font-semibold",
            part.username === myUsername?.toLowerCase()
              ? isMine
                ? "bg-white/25"
                : "bg-(--primary)/20 text-(--primary)"
              : isMine
                ? "underline decoration-white/50"
                : "text-(--primary)",
          ].join(" ")}
        >
          {part.text}
        </span>
      ) : (
        <span key={`${keyPrefix}-${index}`}>{part.text}</span>
      ),
    );
  };

  const renderNodes = (nodes: FormatNode[], keyPrefix: string): React.ReactNode[] =>
    nodes.map((node, index) => {
      const key = `${keyPrefix}.${index}`;

      switch (node.type) {
        case "text":
          return renderText(node.text, key);
        case "bold":
          return <strong key={key}>{renderNodes(node.children, key)}</strong>;
        case "italic":
          return <em key={key}>{renderNodes(node.children, key)}</em>;
        case "strike":
          return <s key={key}>{renderNodes(node.children, key)}</s>;
        case "code":
          return (
            <code
              key={key}
              className={[
                "rounded px-1 py-0.5 font-mono text-[0.85em]",
                isMine ? "bg-black/20" : "bg-(--background)",
              ].join(" ")}
            >
              {node.text}
            </code>
          );
        case "codeblock":
          return (
            <code
              key={key}
              className={[
                "my-1 block overflow-x-auto whitespace-pre rounded-lg p-2 font-mono text-xs",
                isMine ? "bg-black/20" : "bg-(--background)",
              ].join(" ")}
            >
              {node.text}
            </code>
          );
        case "link":
          return (
            <a
              key={key}
              href={node.href}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="break-all underline underline-offset-2"
              onClick={(event) => event.stopPropagation()}
            >
              {node.text}
            </a>
          );
      }
    });

  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-5">
      {renderNodes(parseFormatting(text), "n")}
    </p>
  );
}

/** Case-insensitive search over the text of visible messages. */
export function findMessageMatches(
  messages: Message[],
  query: string,
): string[] {
  const needle = query.trim().toLocaleLowerCase();

  if (!needle) {
    return [];
  }

  return messages
    .filter(
      (message) =>
        !message.deleted &&
        (message.text.toLocaleLowerCase().includes(needle) ||
          message.file?.name.toLocaleLowerCase().includes(needle)),
    )
    .map((message) => message.id);
}

/* ============================================================
   COMPONENT
   ============================================================ */

/**
 * ChatArea
 *
 * បង្ហាញការសន្ទនាដែលបានជ្រើសបច្ចុប្បន្ន។
 */
export function ChatArea({
  conversationId,
  conversationName,
  conversationFallback,
  conversationAvatarUrl,
  statusText,
  isGroup = false,
  senderProfiles,
  onStartCall,
  onOpenInfo,
  theme = null,
  messages,
  isTyping = false,
  onBack,
  onSendMessage,
  onRetryMessage,
  isLoadingMessages = false,
  onEditMessage,
  onDeleteMessage,
  onTypingChange,
  onSelectFile,
  presence,
  currentUserId,
  currentUsername,
  mentionCandidates = [],
  onSendVoice,
  onPinMessage,
  onForwardMessage,
  focusMessageId,
  onFocusHandled,
  starredMessageIds,
  onStarMessage,
  onReportMessage,
  canTranslate = false,
  autoTranslate = null,
  canSchedule = false,
  onOpenImage,
  onOpenPost,
  onSendSticker,
  onSendGif,
  onSendMyGif,
  onSaveGif,
  onSaveGifFromMessage,
  onSendLocation,
  canAttach,
  onCreatePoll,
  onVotePoll,
  onClosePoll,
  isGroupOwner = false,
  onStartGroupCall,
  onJoinGroupCall,
  activeGroupCallId = null,
  seenBy = null,
  onError,
  pauses = 0,
  hasOlderMessages = false,
  isLoadingOlder = false,
  onLoadOlder,
  serverPinnedMessages = [],
  onJumpToMessage,
}: ChatAreaProps) {
  /* ----------------------------------------------------------
   * PINNED MESSAGES (newest pin first; click cycles through)
   * ---------------------------------------------------------- */

  // Loaded messages are the freshest copy; the server list adds
  // pins that are older than the loaded history.
  const loadedIds = new Set(messages.map((message) => message.id));

  const pinnedMessages = [
    ...messages.filter((message) => message.pinnedAt && !message.deleted),
    ...serverPinnedMessages.filter(
      (message) => !loadedIds.has(message.id) && message.pinnedAt && !message.deleted,
    ),
  ].sort((a, b) => (b.pinnedAt ?? "").localeCompare(a.pinnedAt ?? ""));

  const [pinIndex, setPinIndex] = useState(0);
  const safePinIndex = pinnedMessages.length
    ? Math.min(pinIndex, pinnedMessages.length - 1)
    : 0;
  const currentPin = pinnedMessages[safePinIndex];

  const knownUsernames = new Set(
    mentionCandidates.map((candidate) => candidate.username.toLowerCase()),
  );

  const composerMentionCandidates = mentionCandidates.filter(
    (candidate) => candidate.id !== currentUserId,
  );


  const [selectedImageUrl, setSelectedImageUrl,] 
        = useState<string | null>(null);

        /* ==========================================================
 * CLOSE IMAGE LIGHTBOX WITH ESC
 * ========================================================== */

useEffect(() => {
  if (!selectedImageUrl) {
    return;
  }

  const handleKeyDown = (
    event: KeyboardEvent,
  ) => {
    if (event.key === "Escape") {
      setSelectedImageUrl(null);
    }
  };

  window.addEventListener(
    "keydown",
    handleKeyDown,
  );

  return () => {
    window.removeEventListener(
      "keydown",
      handleKeyDown,
    );
  };
}, [selectedImageUrl]);

  /* ==========================================================
 * ចាប់ផ្តើមកែសម្រួលសារ
 * ========================================================== */

const handleStartEdit = (message: Message) => {
  // អនុញ្ញាតឱ្យកែសម្រួលតែសាររបស់ខ្លួនប៉ុណ្ណោះ។
  if (message.sender !== "me") {
    return;
  }

  setEditingMessageId(message.id);
  setEditingText(message.text);

  setActiveMessageId(null);
  setReactionMessageId(null);
  setReplyingTo(null);
};


/* ==========================================================
 * បោះបង់ការកែសម្រួលសារ
 * ========================================================== */

const handleCancelEdit = () => {
  setEditingMessageId(null);
  setEditingText("");
};


/* ==========================================================
 * រក្សាទុកការកែសម្រួលសារ
 * ========================================================== */

const handleSaveEdit = () => {
  const trimmedText = editingText.trim();

  if (!editingMessageId || !trimmedText) {
    return;
  }

  onEditMessage(
    editingMessageId,
    trimmedText,
  );

  setEditingMessageId(null);
  setEditingText("");
};

    /* ==========================================================
   * ស្ថានភាពសកម្មភាពសារ
   * ========================================================== */

  const [activeMessageId, setActiveMessageId] = useState<string | null>(
    null,
  );

  /* ==========================================================
   * TRANSLATIONS (only for me, never saved)
   *
   * Kept with the text they translate: after an edit the old
   * translation no longer shows.
   * ========================================================== */

  const [translations, setTranslations] = useState<Record<string, MessageTranslation>>({});
  // The ⋯ menu lists the languages to translate this message into.
  const [translateMenuFor, setTranslateMenuFor] = useState<string | null>(null);
  // Auto-translated messages I switched back to the original.
  const [originalShown, setOriginalShown] = useState<Set<string>>(() => new Set());
  const autoTranslationOf = useAutoTranslations(conversationId, messages, autoTranslate);
  const scheduled = useScheduledMessages(conversationId, canSchedule);

  const translationOf = (message: Message): MessageTranslation | null => {
    const translation = translations[message.id];
    return translation && translation.source === message.text ? translation : null;
  };

  const handleHideTranslation = (message: Message) => {
    const current = translationOf(message);
    setActiveMessageId(null);

    if (current?.state === "shown") {
      setTranslations((all) => ({ ...all, [message.id]: { ...current, state: "hidden" } }));
    }
  };

  const handleTranslate = (message: Message, to: TranslateLanguage) => {
    const current = translationOf(message);
    setActiveMessageId(null);
    setTranslateMenuFor(null);
    rememberTranslateLanguage(to);

    if (current?.state === "loading") return;

    // Already have it in this language: show it again without asking.
    if ((current?.state === "shown" || current?.state === "hidden") && current.to === to) {
      setTranslations((all) => ({ ...all, [message.id]: { ...current, state: "shown" } }));
      return;
    }

    const source = message.text;
    setTranslations((all) => ({ ...all, [message.id]: { state: "loading", source, to } }));

    void requestTranslation(conversationId, message.id, to).then((result) => {
      setTranslations((all) => ({
        ...all,
        [message.id]: result.ok
          ? { state: "shown", source, to, text: result.text }
          : { state: "error", source, to, message: result.message },
      }));
    });
  };

  const toggleOriginal = (messageId: string) =>
    setOriginalShown((shown) => {
      const next = new Set(shown);

      if (next.has(messageId)) next.delete(messageId);
      else next.add(messageId);

      return next;
    });

  /* ==========================================================
 * ស្ថានភាពកែសម្រួលសារ
 * ========================================================== */

const [editingMessageId, setEditingMessageId] =
  useState<string | null>(null);

  // ============================================================
// ការបញ្ជាក់លុបសារ
// រក្សាទុក ID សារដែលកំពុងរង់ចាំការបញ្ជាក់លុប។
// ============================================================
const [deletingMessageId, setDeletingMessageId] =
  useState<string | null>(null);

const [editingText, setEditingText] =
  useState("");
  

  /**
 * គ្រប់គ្រងថាតើសារណាបង្ហាញ
 * ឧបករណ៍ជ្រើសប្រតិកម្មរហ័ស។
 */

  const [reactionMessageId, setReactionMessageId] = useState<string | null>(
  null,
);

/* ==========================================================
 * Message menu placement: open below the message when there
 * is not enough room above it, and never taller than the
 * visible message list.
 * ========================================================== */

const [menuLayout, setMenuLayout] = useState<{
  placement: "up" | "down";
  maxHeight: number;
}>({ placement: "up", maxHeight: MESSAGE_MENU_HEIGHT });

const toggleMessageMenu = (messageId: string, button: HTMLElement) => {
  setReactionMessageId(null);
  setTranslateMenuFor(null);

  if (activeMessageId === messageId) {
    setActiveMessageId(null);
    return;
  }

  const list = button.closest("[data-message-list]") ?? document.body;
  const bounds = list.getBoundingClientRect();
  const anchor = button.getBoundingClientRect();
  const spaceAbove = anchor.top - bounds.top - MENU_GAP;
  const spaceBelow = bounds.bottom - anchor.bottom - MENU_GAP;
  const placement =
    spaceAbove >= MESSAGE_MENU_HEIGHT || spaceAbove >= spaceBelow ? "up" : "down";
  const room = placement === "up" ? spaceAbove : spaceBelow;

  setMenuLayout({
    placement,
    maxHeight: Math.max(MIN_MENU_HEIGHT, Math.min(MESSAGE_MENU_HEIGHT, room)),
  });
  setActiveMessageId(messageId);
};

// Close the menu on a click outside it or on Escape.
useEffect(() => {
  if (!activeMessageId && !reactionMessageId) {
    return;
  }

  const close = () => {
    setActiveMessageId(null);
    setReactionMessageId(null);
  };
  const handlePointerDown = (event: PointerEvent) => {
    const target = event.target as Element | null;

    if (!target?.closest?.("[data-message-actions]")) {
      close();
    }
  };
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      close();
    }
  };

  document.addEventListener("pointerdown", handlePointerDown);
  window.addEventListener("keydown", handleKeyDown);
  window.addEventListener("resize", close);

  return () => {
    document.removeEventListener("pointerdown", handlePointerDown);
    window.removeEventListener("keydown", handleKeyDown);
    window.removeEventListener("resize", close);
  };
}, [activeMessageId, reactionMessageId]);

  const [replyingTo, setReplyingTo] = useState<Message | null>(null);

  /* ----------------------------------------------------------
   * SEARCH IN CONVERSATION
   * Matches are in time order; the newest match is shown first
   * (matchFromEnd = 0) and "older" walks back in time.
   * ---------------------------------------------------------- */

  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchFromEnd, setMatchFromEnd] = useState(0);

  const searchMatches = isSearchOpen
    ? findMessageMatches(messages, searchQuery)
    : [];

  const activeMatchId =
    searchMatches.length > 0
      ? searchMatches[
          searchMatches.length -
            1 -
            Math.min(matchFromEnd, searchMatches.length - 1)
        ]
      : null;

  const scrollToMessage = (messageId: string) => {
    document
      .getElementById(`message-${messageId}`)
      ?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  };

  /** Scroll to a message, loading older history first if needed. */
  const goToMessage = async (messageId: string) => {
    if (document.getElementById(`message-${messageId}`)) {
      scrollToMessage(messageId);
      return;
    }

    if (onJumpToMessage && (await onJumpToMessage(messageId))) {
      requestAnimationFrame(() => scrollToMessage(messageId));
      return;
    }

    onError?.(t("That message is no longer available."));
  };

  useEffect(() => {
    if (activeMatchId) {
      scrollToMessage(activeMatchId);
    }
  }, [activeMatchId]);

  // Jump requested from outside (global search, starred list):
  // wait until this chat's first messages are in, then go.
  const hasMessages = messages.length > 0;

  const focusOnMessage = useEffectEvent((target: string) => {
    onFocusHandled?.();

    void (async () => {
      await goToMessage(target);

      // Briefly highlight the message.
      requestAnimationFrame(() => {
        const element = document.getElementById(`message-${target}`);
        element?.classList.add("message-flash");
        window.setTimeout(() => element?.classList.remove("message-flash"), 1600);
      });
    })();
  });

  useEffect(() => {
    if (focusMessageId && hasMessages) {
      focusOnMessage(focusMessageId);
    }
  }, [focusMessageId, hasMessages]);

  const closeSearch = () => {
    setIsSearchOpen(false);
    setSearchQuery("");
    setMatchFromEnd(0);
  };

  /* ==========================================================
 * ស្ថានភាពរមូរ
 * ========================================================== */

const [showScrollButton, setShowScrollButton] = useState(false);
const [newMessageCount, setNewMessageCount] = useState(0);

  /* ==========================================================
 * ស្ថានភាពប្រតិកម្ម
 * ========================================================== */

/** What the server told about, by message. */
const [savedReactions, setSavedReactions] = useState<
  Record<string, ReactionSummary[]>
>({});
/** My taps it hasn't answered yet: shown at once. */
const [reactionTaps, setReactionTaps] = useState<MyReaction[]>([]);
const reactions = withMyReactions(savedReactions, reactionTaps);

  /* ==========================================================
 * SEND MESSAGE FROM COMPOSER
 *
 * Supports:
 * - Text
 * - Image
 * - Image + text
 * - Reply + image
 * ========================================================== */

const handleComposerSendMessage = (
  text: string,
  file?: File,
) => {
  const trimmedText =
    text.trim();

  // Allow image-only messages.
  if (
    !trimmedText &&
    !file
  ) {
    return;
  }

  const replyReference =
    replyingTo
      ? {
          id: replyingTo.id,
          sender: replyingTo.sender,
          senderId: replyingTo.senderId,
          text: describeForReply(replyingTo),
        }
      : undefined;

  onSendMessage(
    trimmedText,
    replyReference,
    file,
  );

  /* --------------------------------------------------------
   * Clear reply mode.
   * -------------------------------------------------------- */

  setReplyingTo(null);
};

const handleComposerSendVoice = (file: File, durationMs: number) => {
  onSendVoice?.(
    file,
    durationMs,
    replyingTo
      ? {
          id: replyingTo.id,
          sender: replyingTo.sender,
          senderId: replyingTo.senderId,
          text: describeForReply(replyingTo),
        }
      : undefined,
  );

  setReplyingTo(null);
};

/* ==========================================================
 * ប្រតិកម្មរហ័ស
 * ========================================================== */

const quickReactions = ["👍", "❤️", "😂", "😮", "😢", "🔥"];

/* ==========================================================
 * REACTIONS
 *
 * All of the chat's when it opens, after that only of the
 * message that changed.
 * ========================================================== */

const getReactionsApiUrl = (messageId: string) =>
  `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/reactions`;

const loadMessageReactions = (messageId: string) =>
  attempt(async () => {
    const response = await fetch(getReactionsApiUrl(messageId), { cache: "no-store" });
    const result = response.ok ? await response.json() : null;

    if (Array.isArray(result?.data)) {
      setSavedReactions((current) => ({ ...current, [messageId]: result.data }));
    }
  }, (error: unknown) => {
    console.error("Failed to load message reactions:", error);
  });

/*
 * `cancelled` ការពារ response ចាស់ (ការសន្ទនាមុន)
 * មិនឱ្យសរសេរជាន់លើប្រតិកម្មរបស់ការសន្ទនាបច្ចុប្បន្ន។
 */
useEffect(() => {
  if (!conversationId) {
    return;
  }

  let cancelled = false;

  void fetchConversationReactions(conversationId).then((data) => {
    if (!cancelled && data) {
      setSavedReactions(data);
    }
  });

  return () => {
    cancelled = true;
  };
}, [conversationId, pauses]);

/** Somebody reacted, in any of my chats. */
const handleNewReaction = useEffectEvent((messageId: string) => {
  if (messages.some((message) => message.id === messageId)) {
    void loadMessageReactions(messageId);
  }
});

useEffect(() => {
  if (!conversationId) {
    return;
  }

  let cancelled = false;

  const channel = subscribeToReactions((messageId) => {
    if (cancelled) {
      return;
    }

    if (messageId) {
      handleNewReaction(messageId);
      return;
    }

    // One was taken back: Realtime doesn't say from which message.
    void fetchConversationReactions(conversationId).then((data) => {
      if (!cancelled && data) {
        setSavedReactions(data);
      }
    });
  });

  return () => {
    cancelled = true;
    void channel.unsubscribe();
  };
}, [conversationId]);

/** Taps reach the server one after the other: the last one counts. */
const reactionQueueRef = useRef<Promise<unknown>>(Promise.resolve());

/** Add my reaction, or take it back. */
const handleReaction = (messageId: string, emoji: string) => {
  const isMine = (reactions[messageId] ?? []).some(
    (reaction) => reaction.emoji === emoji && reaction.reacted,
  );
  const tap: MyReaction = { messageId, emoji, reacted: !isMine };

  const send = () =>
    attempt(async () => {
      const response = await fetch(getReactionsApiUrl(messageId), {
        method: tap.reacted ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emoji }),
      });

      return response.ok;
    }, (error: unknown) => {
      console.error("Failed to update reaction:", error);
      return false;
    });

  setReactionTaps((current) => [...current, tap]);

  reactionQueueRef.current = reactionQueueRef.current.then(send).then((isSaved) => {
    setReactionTaps((current) => current.filter((item) => item !== tap));

    if (isSaved) {
      setSavedReactions((current) => withMyReactions(current, [tap]));
    } else {
      onError?.(t("Could not send the reaction"));
      void loadMessageReactions(messageId);
    }
  });
};


      /* ==========================================================
     រមូរស្វ័យប្រវត្តិ
     ========================================================== */

  const messagesEndRef =
    useRef<HTMLDivElement | null>(null);

    const messagesContainerRef =
  useRef<HTMLDivElement | null>(null);


  /**
   * រមូរទៅសារថ្មីបំផុត រាល់ពេល
   * បញ្ជីសារផ្លាស់ប្តូរ។
   */
    /* ==========================================================
 * រមូរស្វ័យប្រវត្តិ
 *
 * រមូរស្វ័យប្រវត្តិតែពេលអ្នកប្រើនៅជិត
 * ផ្នែកខាងក្រោមនៃការសន្ទនា។
 * ========================================================== */
/**
 * ថាតើអ្នកប្រើនៅជិតខាងក្រោម *មុនពេល* សារថ្មីចូលមក។
 * ធ្វើបច្ចុប្បន្នភាពនៅក្នុង scroll handler។
 */
const isNearBottomRef = useRef(true);

/**
 * id និងចំនួនសារពី render មុន ដើម្បីបែងចែក
 * "សារថ្មី" ពីការកែសារ / status / ការលុប។
 */
const lastMessageIdRef = useRef<string | null>(null);
const messageCountRef = useRef(0);

/** Scroll position saved before older messages are added on top. */
const restoreScrollRef = useRef<{
  scrollHeight: number;
  scrollTop: number;
  firstId: string | null;
} | null>(null);

useLayoutEffect(() => {
  const saved = restoreScrollRef.current;
  const container = messagesContainerRef.current;

  if (!saved || !container) {
    return;
  }

  if (messages[0]?.id !== saved.firstId) {
    // Older messages were added above: keep the same messages in view.
    container.scrollTop =
      container.scrollHeight - saved.scrollHeight + saved.scrollTop;
    restoreScrollRef.current = null;
  } else if (!isLoadingOlder) {
    // Finished without adding anything.
    restoreScrollRef.current = null;
  }
}, [messages, isLoadingOlder]);

const handleMessagesScroll = () => {
  const container = messagesContainerRef.current;

  if (!container) {
    return;
  }

  // A menu opened on a message would float away from it: close it.
  if (activeMessageId || reactionMessageId) {
    setActiveMessageId(null);
    setReactionMessageId(null);
  }

  const distanceFromBottom =
    container.scrollHeight -
    container.scrollTop -
    container.clientHeight;

  const isNearBottom = distanceFromBottom < 120;

  isNearBottomRef.current = isNearBottom;

  // Near the top: load the previous page, keeping the view still.
  if (
    container.scrollTop < 150 &&
    hasOlderMessages &&
    !isLoadingOlder &&
    onLoadOlder &&
    !restoreScrollRef.current
  ) {
    restoreScrollRef.current = {
      scrollHeight: container.scrollHeight,
      scrollTop: container.scrollTop,
      firstId: messages[0]?.id ?? null,
    };
    onLoadOlder();
  }

  setShowScrollButton(!isNearBottom);

  if (isNearBottom) {
    setNewMessageCount(0);
  }
};

useEffect(() => {
  const lastMessage = messages[messages.length - 1];
  const lastMessageId = lastMessage?.id ?? null;

  const previousLastMessageId = lastMessageIdRef.current;
  const previousCount = messageCountRef.current;

  lastMessageIdRef.current = lastMessageId;
  messageCountRef.current = messages.length;

  // គ្មានសារថ្មីទេ (កែសារ, status delivered/read, លុប)។
  if (
    !lastMessage ||
    lastMessageId === previousLastMessageId ||
    messages.length <= previousCount
  ) {
    return;
  }

  // ការផ្ទុកលើកដំបូង៖ លោតទៅខាងក្រោមភ្លាមៗ។
  if (previousLastMessageId === null) {
    messagesEndRef.current?.scrollIntoView({
      behavior: "auto",
      block: "end",
    });

    return;
  }

  // សាររបស់ខ្លួន ឬអ្នកប្រើនៅខាងក្រោមរួចហើយ៖ រមូរតាម។
  if (lastMessage.sender === "me" || isNearBottomRef.current) {
    messagesEndRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "end",
    });

    return;
  }

  // អ្នកប្រើកំពុងអានសារចាស់ៗ៖ រាប់សារថ្មី។
  setNewMessageCount((count) => count + 1);
}, [messages]);

  /* ==========================================================
     ទទួលការសន្ទនាដែលបានជ្រើស
     ========================================================== */

  const displayName =
    conversationName?.trim() || t("Conversation");

  const displayFallback =
    conversationFallback ||
    displayName.charAt(0).toUpperCase();

  const isRemoteOnline =
    presence?.status === "online";


  /* ==========================================================
     បង្ហាញ
     ========================================================== */

  return (
    <section
      data-chat-theme={theme?.id}
      style={chatThemeStyle(theme)}
      className="
        flex
        h-full
        min-h-0
        flex-col
        bg-[var(--background)]
      "
    >


        {/* ============================================================
 * CHAT HEADER
 * ============================================================ */}

<header
  className="
    flex
    h-[var(--header-height)]
    shrink-0
    items-center
    justify-between
    border-b
    border-[var(--border)]
    bg-[var(--surface)]
    px-4
    py-2.5
    shadow-sm
    transition-all
    duration-200
  "
>
  {/* ==========================================================
   * LEFT SIDE
   * ========================================================== */}

  <div className="flex min-w-0 items-center gap-2.5 md:gap-3">
    {/* --------------------------------------------------------
     * MOBILE BACK BUTTON
     *
     * Only visible on mobile.
     * -------------------------------------------------------- */}

    {onBack && (
      <button
        type="button"
        onClick={onBack}
        aria-label={t("Back to conversations")}
        title={t("Back to conversations")}
        className="
          flex
          h-9
          w-9
          shrink-0
          items-center
          justify-center
          rounded-lg
          text-xl
          text-[var(--text-secondary)]
          transition-all
          duration-150
          hover:scale-105
          hover:bg-[var(--surface-hover)]
          hover:text-[var(--text-primary)]
          active:scale-95
          md:hidden
        "
      >
        <ArrowLeft aria-hidden="true" size={20} />
      </button>
    )}

    {/* --------------------------------------------------------
     * AVATAR
     * -------------------------------------------------------- */}

    <Avatar
  src={conversationAvatarUrl ?? undefined}
  alt={displayName}
  fallback={displayFallback}
  size="md"
  online={presence?.status === "online"}
  className="transition-transform duration-200 hover:scale-[1.03]"
/>

    {/* --------------------------------------------------------
     * USER / CONVERSATION INFO
     * -------------------------------------------------------- */}

    <div className="min-w-0">
      <h2 className="
  truncate
  text-sm
  font-semibold
  text-[var(--text-primary)]
  transition-colors
  duration-200
">
        {displayName}
      </h2>

      <p
        className={[
          "mt-0.5 truncate text-xs leading-4 transition-all duration-200",
          isTyping
            ? "font-medium text-[var(--primary)]"
            : "text-[var(--text-secondary)]",
        ].join(" ")}
      >
         {isTyping
  ? t("typing...")
  : statusText
    ? statusText
  : presence?.status === "online"
    ? t("Online")
    : presence?.lastSeen
      ? t("Last seen {when}", { when: presence.lastSeen })
      : t("Offline")}
      </p>
    </div>
  </div>

  {/* ==========================================================
   * RIGHT SIDE ACTIONS
   * ========================================================== */}

  <div className="flex shrink-0 items-center gap-1.5">
    {/* --------------------------------------------------------
     * SEARCH BUTTON
     * -------------------------------------------------------- */}

    <button
      type="button"
      onClick={() => (isSearchOpen ? closeSearch() : setIsSearchOpen(true))}
      aria-label={t("Search in conversation")}
      aria-pressed={isSearchOpen}
      title={t("Search in conversation")}
      className="flex h-9 w-9 items-center justify-center rounded-lg text-base text-(--text-secondary) transition-all duration-150 hover:scale-[1.04] hover:bg-(--surface-hover) hover:text-(--text-primary) active:scale-95"
    >
      <Search aria-hidden="true" size={18} />
    </button>

    {/* --------------------------------------------------------
     * CALL BUTTONS (1:1 only)
     * -------------------------------------------------------- */}

    {isGroup && onStartGroupCall && (
      <>
        <button
          type="button"
          onClick={() => onStartGroupCall(false)}
          aria-label={t("Start group call")}
          title={t("Group voice call")}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-base text-(--text-secondary) transition-all duration-150 hover:scale-[1.04] hover:bg-(--surface-hover) hover:text-(--text-primary) active:scale-95"
        >
          <Phone aria-hidden="true" size={18} />
        </button>
        <button
          type="button"
          onClick={() => onStartGroupCall(true)}
          aria-label={t("Start group video call")}
          title={t("Group video call")}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-base text-(--text-secondary) transition-all duration-150 hover:scale-[1.04] hover:bg-(--surface-hover) hover:text-(--text-primary) active:scale-95"
        >
          <Video aria-hidden="true" size={18} />
        </button>
      </>
    )}

    {onStartCall && (
      <>
        <button
          type="button"
          onClick={() => onStartCall(false)}
          aria-label={t("Start a call")}
          title={t("Voice call")}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-base text-(--text-secondary) transition-all duration-150 hover:scale-[1.04] hover:bg-(--surface-hover) hover:text-(--text-primary) active:scale-95"
        >
          <Phone aria-hidden="true" size={18} />
        </button>

        <button
          type="button"
          onClick={() => onStartCall(true)}
          aria-label={t("Start a video call")}
          title={t("Video call")}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-base text-(--text-secondary) transition-all duration-150 hover:scale-[1.04] hover:bg-(--surface-hover) hover:text-(--text-primary) active:scale-95"
        >
          <Video aria-hidden="true" size={18} />
        </button>
      </>
    )}

    {/* --------------------------------------------------------
     * MORE BUTTON
     * -------------------------------------------------------- */}

    {onOpenInfo && (
    <button
      type="button"
      onClick={onOpenInfo}
      aria-label={t("More conversation options")}
      title={t("More options")}
      className="
        lg:hidden
        flex
        h-9
        w-9
        items-center
        justify-center
        rounded-lg
        text-lg
        text-[var(--text-secondary)]
        transition-all
        duration-150
        hover:scale-105
        hover:bg-[var(--surface-hover)]
        hover:text-[var(--text-primary)]
        active:scale-95
      "
    >
      
      ⋮
    </button>
    )}
  </div>

  </header>

  {currentPin && (
    <div className="flex shrink-0 items-center gap-2 border-b border-(--border) bg-(--surface) px-4 py-1.5">
      <button
        type="button"
        onClick={() => {
          void goToMessage(currentPin.id);
          setPinIndex((safePinIndex + 1) % pinnedMessages.length);
        }}
        aria-label={t("Go to pinned message")}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1 py-1 text-left hover:bg-(--surface-hover)"
      >
        <Pin aria-hidden="true" size={16} className="shrink-0 text-(--primary)" />
        <span className="min-w-0">
          <span className="block text-[11px] font-semibold text-(--primary)">
            {t("Pinned message")}
            {pinnedMessages.length > 1
              ? ` ${safePinIndex + 1} / ${pinnedMessages.length}`
              : ""}
          </span>
          <span className="block truncate text-xs text-(--text-secondary)">
            {describeForReply(currentPin) || "…"}
          </span>
        </span>
      </button>

      {onPinMessage && (
        <button
          type="button"
          onClick={() => onPinMessage(currentPin.id, false)}
          aria-label={t("Unpin message")}
          title={t("Unpin")}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-(--text-muted) hover:bg-(--surface-hover) hover:text-(--text-primary)"
        >
          <X aria-hidden="true" size={16} />
        </button>
      )}
    </div>
  )}

  {isSearchOpen && (
    <div className="flex shrink-0 items-center gap-2 border-b border-(--border) bg-(--surface) px-4 py-2">
      <label htmlFor="conversation-search" className="sr-only">
        {t("Search messages")}
      </label>
      <input
        id="conversation-search"
        type="search"
        autoFocus
        value={searchQuery}
        onChange={(event) => {
          setSearchQuery(event.target.value);
          setMatchFromEnd(0);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            closeSearch();
          }

          if (event.key === "Enter" && searchMatches.length > 0) {
            event.preventDefault();
            // Enter = older, Shift+Enter = newer
            setMatchFromEnd((current) =>
              event.shiftKey
                ? (current - 1 + searchMatches.length) % searchMatches.length
                : (current + 1) % searchMatches.length,
            );
          }
        }}
        placeholder={t("Search messages…")}
        className="h-8 min-w-0 flex-1 rounded-lg border border-(--border) bg-(--background) px-3 text-sm outline-none focus:border-(--primary)"
      />

      <span className="shrink-0 text-xs text-(--text-muted)" aria-live="polite">
        {searchQuery.trim()
          ? searchMatches.length > 0
            ? `${searchMatches.length - Math.min(matchFromEnd, searchMatches.length - 1)}/${searchMatches.length}`
            : t("No results")
          : ""}
      </span>

      <button
        type="button"
        aria-label={t("Older result")}
        disabled={searchMatches.length < 2}
        onClick={() =>
          setMatchFromEnd((current) => (current + 1) % searchMatches.length)
        }
        className="flex h-8 w-8 items-center justify-center rounded-lg text-(--text-secondary) hover:bg-(--surface-hover) disabled:opacity-40"
      >
        <ChevronUp aria-hidden="true" size={18} />
      </button>
      <button
        type="button"
        aria-label={t("Newer result")}
        disabled={searchMatches.length < 2}
        onClick={() =>
          setMatchFromEnd(
            (current) => (current - 1 + searchMatches.length) % searchMatches.length,
          )
        }
        className="flex h-8 w-8 items-center justify-center rounded-lg text-(--text-secondary) hover:bg-(--surface-hover) disabled:opacity-40"
      >
        <ChevronDown aria-hidden="true" size={18} />
      </button>
      <button
        type="button"
        aria-label={t("Close search")}
        onClick={closeSearch}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-(--text-muted) hover:bg-(--surface-hover)"
      >
        <X aria-hidden="true" size={16} />
      </button>
    </div>
  )}

      {/* ======================================================
         MESSAGE HISTORY
         ====================================================== */}

      <div
  ref={messagesContainerRef}
  data-message-list
  onScroll={handleMessagesScroll}
  className="relative min-h-0 flex-1 overflow-y-auto [background:var(--chat-bg)]"
>

        <div className="mx-auto flex max-w-3xl flex-col gap-5 px-3 py-5 sm:px-4 sm:py-6">

{messages.length > 0 && (hasOlderMessages || isLoadingOlder) && (
  <div className="flex justify-center">
    <button
      type="button"
      onClick={() => {
        const container = messagesContainerRef.current;

        if (container && !restoreScrollRef.current) {
          restoreScrollRef.current = {
            scrollHeight: container.scrollHeight,
            scrollTop: container.scrollTop,
            firstId: messages[0]?.id ?? null,
          };
        }

        onLoadOlder?.();
      }}
      disabled={isLoadingOlder}
      className="rounded-full border border-(--border) bg-(--surface) px-3 py-1 text-xs text-(--text-secondary) transition hover:bg-(--surface-hover) disabled:opacity-60"
    >
      {isLoadingOlder ? t("Loading older messages…") : t("Load older messages")}
    </button>
  </div>
)}

<div className="space-y-1">
  {messages.length === 0 && isLoadingMessages ? (
    <div role="status" aria-label={t("Loading messages…")} className="space-y-3 px-1 py-4">
      {[56, 72, 40, 64, 48].map((width, index) => (
        <div key={index} className={["flex", index % 2 ? "justify-end" : "justify-start"].join(" ")}>
          <div
            className="h-9 animate-pulse rounded-2xl bg-(--surface-hover)"
            style={{ width: `${width}%`, maxWidth: 360 }}
          />
        </div>
      ))}
    </div>
  ) : messages.length === 0 ? (
   <div className="flex min-h-[320px] items-center justify-center px-6 transition-all duration-200">
      <div className="flex flex-col items-center text-center animate-in fade-in zoom-in-95 duration-200">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--surface-hover)] text-2xl shadow-sm transition-transform duration-200 hover:scale-[1.04] hover:shadow-md">
          <MessageCircle aria-hidden="true" size={28} className="text-(--primary)" />
      </div>

        <h3 className="mt-4 text-base font-semibold text-[var(--text-primary)] transition-all duration-200">
          {t("No messages yet")}
        </h3>

        <p className="mx-auto mt-1 max-w-sm text-sm leading-5 text-[var(--text-secondary)] transition-all duration-200">
          {t("Start the conversation by sending the first message.")}
        </p>
      </div>
    </div>
  ) : (
    messages.map((message, index) => {
    /* --------------------------------------------------------
     * MESSAGE GROUPING
     *
     * Check the previous and next message sender.
     * -------------------------------------------------------- */

    const isMine = message.sender === "me";
    // Stickers and GIFs float without a bubble.
    const isBare = !message.deleted && Boolean(message.sticker || message.gifUrl);

    const previousMessage = messages[index - 1];
    const nextMessage = messages[index + 1];

    // In groups, different people are different "senders".
    const senderKey = (item: Message) =>
      item.sender === "me" ? "me" : (item.senderId ?? "other");

    const isFirstInGroup =
      !previousMessage ||
      senderKey(previousMessage) !== senderKey(message);

    const isLastInGroup =
      !nextMessage ||
      senderKey(nextMessage) !== senderKey(message);

    const senderProfile =
      isGroup && !isMine && message.senderId
        ? senderProfiles?.[message.senderId]
        : undefined;

    const showSenderName = isGroup && !isMine && isFirstInGroup;

    /* --------------------------------------------------------
     * GROUP SPACING
     *
     * Bigger gap when sender changes.
     * Smaller gap inside the same group.
     * -------------------------------------------------------- */

    const spacingClass = isFirstInGroup
      ? "mt-3"
      : "mt-0.5";

    // "Dara changed the theme": a quiet line, not a bubble.
    if (message.event && !message.deleted) {
      const who = isGroup
        ? (senderProfile ?? senderProfiles?.[message.senderId ?? ""])?.displayName ?? t("Someone")
        : displayName;

      return (
        <div key={message.id} id={`message-${message.id}`} className="my-2 flex justify-center px-6">
          <p className="rounded-full bg-(--surface)/85 px-3 py-1 text-center text-xs text-(--text-secondary) shadow-sm backdrop-blur">
            {describeThemeEvent(message.event, isMine, who)}
          </p>
        </div>
      );
    }

    return (
      <div
        key={message.id}
        id={`message-${message.id}`}
        className={[
          "group flex w-full flex-wrap scroll-mt-24 rounded-xl transition-colors",
          spacingClass,
          isMine ? "justify-end" : "justify-start",
          activeMatchId === message.id ? "bg-(--primary)/10" : "",
        ].join(" ")}
      >
        {/* ====================================================
         * MESSAGE ROW
         * ==================================================== */}

        <div
          className={[
            "flex max-w-[88%] items-end gap-2 sm:max-w-[72%] lg:max-w-[65%]",
            isMine ? "flex-row-reverse" : "flex-row",
          ].join(" ")}
        >
          {/* ==================================================
           * SENDER AVATAR (groups: last message of each run)
           * ================================================== */}

          {isGroup && !isMine && (
            <div className="w-8 shrink-0">
              {isLastInGroup && (
                <Avatar
                  src={senderProfile?.avatarUrl ?? undefined}
                  alt={senderProfile?.displayName ?? t("Member")}
                  fallback={senderProfile?.displayName ?? "?"}
                  size="sm"
                />
              )}
            </div>
          )}

          {/* ==================================================
           * MESSAGE BUBBLE
           * ================================================== */}

          <div
            className={[
              "min-w-0 transition-all duration-200",
              isBare
                ? "bg-transparent text-(--text-primary)"
                : isMine
                  ? "bg-[var(--primary)] px-3.5 py-2.5 text-white shadow-sm hover:-translate-y-px hover:shadow-md"
                  : "border border-[var(--border)] bg-[var(--bubble-other,var(--surface))] px-3.5 py-2.5 text-[var(--bubble-other-text,var(--text-primary))] shadow-sm hover:-translate-y-px hover:shadow-md",

              /* ----------------------------------------------
               * BUBBLE CORNERS
               * ---------------------------------------------- */

              isMine
                ? isFirstInGroup
                  ? "rounded-2xl rounded-br-md"
                  : isLastInGroup
                    ? "rounded-2xl rounded-tr-md"
                    : "rounded-xl rounded-r-md"
                : isFirstInGroup
                  ? "rounded-2xl rounded-bl-md"
                  : isLastInGroup
                    ? "rounded-2xl rounded-tl-md"
                    : "rounded-xl rounded-l-md",
            ].join(" ")}
          >

            {showSenderName && (
              <p className="mb-0.5 truncate text-xs font-semibold text-(--primary)">
                {senderProfile?.displayName ?? t("Former member")}
              </p>
            )}

            {message.forwarded && !message.deleted && (
              <p
                className={[
                  "mb-1 flex items-center gap-1 text-[11px] italic",
                  isMine ? "text-white/70" : "text-(--text-muted)",
                ].join(" ")}
              >
                <Forward aria-hidden="true" size={12} /> {t("Forwarded")}
              </p>
            )}

            {/* ------------------------------------------------
 * REPLY REFERENCE
 *
 * Shows the original message that this message
 * is replying to. Click → scroll to it.
 * ------------------------------------------------ */}

{message.replyTo && !message.deleted && (
  <button
    type="button"
    onClick={() => void goToMessage(message.replyTo!.id)}
    className={[
      "mb-1.5 block w-full rounded-lg border-l-2 px-2.5 py-1.5 text-left text-xs",
      isMine
        ? "border-white/60 bg-white/10 text-white/85"
        : "border-(--primary) bg-(--surface-hover) text-(--text-secondary)",
    ].join(" ")}
  >
    <span className="block font-semibold">
      {message.replyTo.sender === "me"
        ? t("You")
        : (message.replyTo.senderId &&
            senderProfiles?.[message.replyTo.senderId]?.displayName) ||
          (isGroup ? t("Member") : displayName)}
    </span>
    <span className="line-clamp-2 break-words">
      {message.replyTo.text || "…"}
    </span>
  </button>
)}

{message.deleted ? (
  <p
    className={[
      "text-sm italic",
      isMine ? "text-white/70" : "text-(--text-muted)",
    ].join(" ")}
  >
    <Ban aria-hidden="true" size={13} className="mr-1 inline align-[-2px]" />
    {t("This message was deleted")}
  </p>
) : editingMessageId === message.id ? (
  <div className="min-w-[220px] space-y-2">
    <textarea
      value={editingText}
      onChange={(event) =>
        setEditingText(event.target.value)
      }
      autoFocus
      rows={3}
      className="
        w-full
        resize-none
        rounded-lg
        border
        border-white/20
        bg-black/10
        px-3
        py-2
        text-sm
        text-white
        outline-none
        placeholder:text-white/50
        focus:border-white/40
      "
      onKeyDown={(event) => {
        if (
          event.key === "Enter" &&
          !event.shiftKey &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          handleSaveEdit();
        }

        if (event.key === "Escape") {
          handleCancelEdit();
        }
      }}
    />

    <div className="flex items-center justify-end gap-2">
      <button
        type="button"
        onClick={handleCancelEdit}
        className="
          rounded-md
          px-2.5
          py-1.5
          text-xs
          text-white/70
          transition-colors
          hover:bg-white/10
        "
      >
        {t("Cancel")}
      </button>

      <button
        type="button"
        onClick={handleSaveEdit}
        disabled={!editingText.trim()}
        className="
          rounded-md
          bg-white/20
          px-2.5
          py-1.5
          text-xs
          text-white
          transition-colors
          hover:bg-white/30
          disabled:cursor-not-allowed
          disabled:opacity-40
        "
      >
        {t("Save")}
      </button>
    </div>
  </div>
) : (
  <>
     {message.storyRef && !message.deleted && (
       <div className="mb-1.5 flex items-center gap-2">
         <span className="w-0.5 self-stretch rounded-full bg-current opacity-40" aria-hidden />
         <div
           className={[
             "relative flex h-16 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md text-[7px] leading-tight text-white",
             message.storyRef.expired
               ? "bg-black/30"
               : message.storyRef.kind === "text"
                 ? (STORY_BACKGROUND_CLASSES[message.storyRef.background as StoryBackground] ??
                   STORY_BACKGROUND_CLASSES.indigo)
                 : "bg-black",
           ].join(" ")}
         >
           {message.storyRef.expired ? (
             <span className="px-0.5 text-center opacity-70">{t("Story expired")}</span>
           ) : message.storyRef.imageUrl && message.storyRef.kind === "video" ? (
             <video
               src={message.storyRef.imageUrl}
               muted
               playsInline
               preload="metadata"
               aria-label={t("Story")}
               className="h-full w-full object-cover"
             />
           ) : message.storyRef.imageUrl ? (
             // Signed storage URL.
             // eslint-disable-next-line @next/next/no-img-element
             <img src={message.storyRef.imageUrl} alt={t("Story")} loading="lazy" className="h-full w-full object-cover" />
           ) : (
             <span className="line-clamp-4 px-0.5 text-center">{message.storyRef.text}</span>
           )}
         </div>
         <span className="text-[11px] opacity-75">
           {t(
             describeStoryRef(message.storyRef, isMine),
             { emoji: message.storyRef.reaction ?? "" },
           )}
         </span>
       </div>
     )}

     {message.callInfo && (
       <div className="flex min-w-[200px] items-center gap-3">
         <span
           className={[
             "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base",
             message.callInfo.status === "missed" && !isMine
               ? "bg-red-500/20"
               : isMine
                 ? "bg-white/20"
                 : "bg-(--surface-hover)",
           ].join(" ")}
           aria-hidden
         >
           {message.callInfo.video ? <Video aria-hidden="true" size={16} /> : <Phone aria-hidden="true" size={16} />}
         </span>
         <span className="min-w-0 flex-1 text-sm">
           {describeCall(message.callInfo, isMine).replace(/^\S+\s/, "")}
         </span>
         {message.callInfo.group &&
         message.callInfo.status === "ongoing" &&
         onJoinGroupCall &&
         activeGroupCallId !== message.callInfo.callId ? (
           <button
             type="button"
             onClick={() => onJoinGroupCall(message.callInfo!.callId, message.callInfo!.video)}
             className="shrink-0 rounded-full bg-green-500 px-3 py-1 text-xs font-semibold text-white hover:bg-green-600"
           >
             {t("Join")}
           </button>
         ) : !message.callInfo.group && onStartCall ? (
           <button
             type="button"
             onClick={() => onStartCall(message.callInfo!.video)}
             className={[
               "shrink-0 rounded-full px-3 py-1 text-xs font-semibold",
               isMine ? "bg-white/20 hover:bg-white/30" : "bg-(--surface-hover) hover:brightness-110",
             ].join(" ")}
           >
             {t("Call back")}
           </button>
         ) : null}
       </div>
     )}

     {message.sticker && (
       <span role="img" aria-label={`Sticker ${message.sticker}`} className="block select-none text-6xl leading-none">
         {message.sticker}
       </span>
     )}

     {message.gifUrl && (
       // Tenor GIF of unknown size.
       // eslint-disable-next-line @next/next/no-img-element
       <img
         src={message.gifUrl}
         alt={t("GIF")}
         loading="lazy"
         referrerPolicy="no-referrer"
         className="max-h-60 max-w-60 rounded-xl"
       />
     )}

     {message.location && !message.deleted && (
       <LocationCard location={message.location} isMine={isMine} />
     )}

     {message.poll && (
       <PollCard
         poll={message.poll}
         isMine={isMine}
         currentUserId={currentUserId}
         canClose={isGroupOwner}
         voterName={(userId) =>
           userId === currentUserId
             ? t("You")
             : (senderProfiles?.[userId]?.displayName ?? t("Former member"))
         }
         onVote={
           onVotePoll
             ? (pollId, optionIds) => onVotePoll(message.id, pollId, optionIds)
             : undefined
         }
         onClose={
           onClosePoll ? (pollId) => onClosePoll(message.id, pollId) : undefined
         }
       />
     )}

     {message.imageUrl && (
  // Remote user upload of unknown size; next/image needs fixed
  // dimensions and remotePatterns, so a plain <img> is used.
  // eslint-disable-next-line @next/next/no-img-element
  <img
    src={message.imageUrl}
    alt={t("Shared image")}
    className="
      mb-2
      max-h-80
      max-w-full
      cursor-pointer
      rounded-xl
      object-cover
      transition-transform
      duration-150
      hover:scale-[1.01]
    "
    loading="lazy"
    onClick={() => {
      if (onOpenImage) {
        onOpenImage(message.id);
        return;
      }

      setSelectedImageUrl(
        message.imageUrl ?? null,
      );
    }}
  />
)}

    {/* ============================================================
     * FILE ATTACHMENT
     * ============================================================ */}
    {message.file && message.file.type.startsWith("audio/") && (
      <AudioPlayer
        url={message.file.url}
        durationMs={message.file.voiceDurationMs}
        voice={message.file.voiceDurationMs != null}
        name={message.file.name}
        onPrimary={isMine}
      />
    )}

    {message.file && message.file.type.startsWith("video/") && (
      <video
        src={message.file.url ?? undefined}
        controls
        preload="metadata"
        playsInline
        aria-label={message.file.name}
        className="mb-2 max-h-80 max-w-full rounded-xl bg-black"
      />
    )}

    {message.file &&
      !message.file.type.startsWith("audio/") &&
      !message.file.type.startsWith("video/") && (
      <a
        href={message.file.url ?? undefined}
        download={message.file.name}
        target="_blank"
        rel="noopener noreferrer"
        aria-disabled={!message.file.url}
        className={[
          "mb-1.5 flex min-w-[200px] items-center gap-3 rounded-xl px-3 py-2.5 transition-colors",
          isMine
            ? "bg-white/15 hover:bg-white/25"
            : "bg-(--surface-hover) hover:bg-(--surface-active)",
        ].join(" ")}
      >
        <span
          aria-hidden="true"
          className={[
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-lg",
            isMine ? "bg-white/20" : "bg-(--primary)/15",
          ].join(" ")}
        >
          <FileText aria-hidden="true" size={18} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">
            {message.file.name}
          </span>
          <span
            className={[
              "block text-xs",
              isMine ? "text-white/70" : "text-(--text-muted)",
            ].join(" ")}
          >
            {formatFileSize(message.file.size)} · {t("Download")}
          </span>
        </span>
      </a>
    )}

    {/* ============================================================
     * MESSAGE TEXT
     * ============================================================ */}
    {(() => {
      if (!message.text) return null;

      const url = !message.imageUrl && !message.file ? findFirstUrl(message.text) : null;
      const sharedPostId = url ? postIdFromLink(url, window.location.origin) : null;
      // A shared post on its own shows only the card, not the link.
      const textIsLink = sharedPostId !== null && message.text.trim() === url;
      const autoTranslation = textIsLink ? null : autoTranslationOf(message);
      const showingOriginal = originalShown.has(message.id);

      return (
        <>
          {!textIsLink && (
            <MessageText
              text={autoTranslation?.state === "translated" && !showingOriginal ? autoTranslation.text : message.text}
              isMine={isMine}
              knownUsernames={knownUsernames}
              myUsername={currentUsername}
            />
          )}
          <AutoTranslationLine
            translation={autoTranslation}
            showingOriginal={showingOriginal}
            onToggle={() => toggleOriginal(message.id)}
            isMine={isMine}
          />
          <TranslationNote translation={translationOf(message)} isMine={isMine} />
          {sharedPostId ? (
            <SharedPostCard postId={sharedPostId} isMine={isMine} onOpen={onOpenPost} />
          ) : url ? (
            <LinkPreviewCard url={url} isMine={isMine} />
          ) : null}
        </>
      );
    })()}
  </>
)}

 {/* ------------------------------------------------
 * MESSAGE REACTIONS
 *
 * Displays reactions that users added to this message.
 * ------------------------------------------------ */}

{!message.deleted && (reactions[message.id]?.length ?? 0) > 0 && (
  <div
    className="
      mt-1
      flex
      flex-wrap
      items-center
      gap-1
    "
  >
    {reactions[message.id].map((reaction) => (
      <button
        key={reaction.emoji}
        type="button"
        onClick={() =>
          handleReaction(
            message.id,
            reaction.emoji,
          )
        }
        className={[
          "inline-flex items-center gap-1",
          "rounded-full border px-2 py-0.5",
          "text-xs transition-all duration-150",
          reaction.reacted
            ? "border-[var(--primary)] bg-white/10"
            : "border-[var(--border)] bg-[var(--surface)]",
          "hover:bg-[var(--surface-hover)]",
          "hover:scale-105 active:scale-95",
        ].join(" ")}
        aria-label={t("Reaction {emoji}", { emoji: reaction.emoji })}
      >
        <span>{reaction.emoji}</span>

        <span className="text-[10px]">
          {reaction.count}
        </span>
      </button>
    ))}
  </div>
)}

            {/* ------------------------------------------------
             * TIMESTAMP
             *
             * Only show timestamp on the last message
             * of each sender group.
             * ------------------------------------------------ */}

            {(isLastInGroup || isPendingMessage(message)) && (
  <div
    className={[
      "mt-1 flex items-center gap-1 text-[10px] leading-4 opacity-80",
      isMine && !(isBare && isPendingMessage(message))
        ? "text-white/70"
        : "text-[var(--text-muted)]",
    ].join(" ")}
  >
    <span>{message.time}</span>

    {/* ========================================================
        MESSAGE STATUS
        Only show status for messages sent by the current user.
       ======================================================== */}
    {isMine && message.status === "sending" ? (
      <span aria-label={t("Sending…")} title={t("Sending…")} className={isBare ? undefined : "text-white/60"}>
        <Clock aria-hidden="true" size={12} className="inline" />
      </span>
    ) : isMine && (message.status === "waiting" || message.status === "failed") ? (
      <>
        <button
          type="button"
          onClick={() => onRetryMessage?.(message.id)}
          className={[
            "inline-flex items-center gap-1 text-left font-semibold underline-offset-2 hover:underline",
            message.status === "failed" && (isBare ? "text-red-500" : "text-red-100"),
          ].join(" ")}
        >
          {message.status === "failed" ? (
            <CircleAlert aria-hidden="true" size={12} className="shrink-0" />
          ) : (
            <Clock aria-hidden="true" size={12} className="shrink-0" />
          )}
          {message.status === "waiting"
            ? t("Waiting for connection")
            : onRetryMessage
              ? t("Not sent · Tap to retry")
              : t("Not sent")}
        </button>
        <button
          type="button"
          onClick={() => setDeletingMessageId(message.id)}
          aria-label={t("Delete message")}
          title={t("Delete message")}
          className="-my-2 -mr-2 shrink-0 p-2 opacity-80 hover:opacity-100"
        >
          <Trash2 aria-hidden="true" size={13} />
        </button>
      </>
    ) : isMine && (
  <span
    aria-label={t("Message {status}", { status: t(message.status ?? "sent") })}
    title={
      message.status === "read"
        ? t("Read")
        : message.status === "delivered"
          ? t("Delivered")
          : t("Sent")
    }
    className={
      message.status === "read"
        ? "font-semibold text-white transition-all duration-200"
        : message.status === "delivered"
          ? "text-white/70 transition-all duration-200"
          : "text-white/50 transition-all duration-200"
    }
  >
    {message.status === "read" || message.status === "delivered" ? (
      <CheckCheck aria-hidden="true" size={14} className="inline" />
    ) : (
      <Check aria-hidden="true" size={14} className="inline" />
    )}
  </span>
)}
  </div>
)}

          </div>
    {/* ============================================================
 * MESSAGE ACTIONS
 * ============================================================ */}

<div data-message-actions className={message.deleted || isPendingMessage(message) ? "hidden" : "relative shrink-0"}>

  {/* ==========================================================
   * MOBILE ACTION BUTTON
   *
   * Mobile does not have hover.
   * Therefore the button is always visible on mobile.
   * ========================================================== */}

  <button
    type="button"
    onClick={(event) => {
      toggleMessageMenu(message.id, event.currentTarget);
    }}
    aria-label={t("Message options")}
    title={t("Message options")}
    className="
      flex
      h-8
      w-8
      items-center
      justify-center
      rounded-lg
      text-sm
      text-[var(--text-muted)]
      transition-all
      duration-150
      hover:scale-105
      hover:bg-[var(--surface-hover)]
      hover:text-[var(--text-primary)]
      active:scale-95
      md:hidden
    "
  >
    ⋯
  </button>
  


  {/* ==========================================================
   * DESKTOP ACTION BUTTON
   *
   * Desktop keeps the hover behavior.
   * ========================================================== */}

  <button
    type="button"
    onClick={(event) => {
      toggleMessageMenu(message.id, event.currentTarget);
    }}
    aria-label={t("Message options")}
    title={t("Message options")}
    className="
  hidden
  h-7
  w-7
  items-center
  justify-center
  rounded-md
  text-sm
  text-[var(--text-muted)]
  opacity-0
  transition-all
  duration-200
  hover:bg-[var(--surface-hover)]
  hover:text-[var(--text-primary)]
  group-hover:opacity-100
  md:group-hover:flex
"
  >
    ⋯
  </button>


  {/* ==========================================================
   * ACTION MENU
   * ========================================================== */}

  {activeMessageId === message.id && (
    <div
      className={[
        "absolute z-50 w-36 overflow-y-auto",
        menuLayout.placement === "up"
          ? "bottom-9 origin-bottom"
          : "top-9 origin-top",
        "rounded-xl border",
        "border-(--border)",
        "bg-(--surface)",
        "p-1 shadow-xl",
        "animate-in fade-in zoom-in-95 duration-150",

        isMine
          ? "right-0"
          : "left-0",
      ].join(" ")}
      style={{ maxHeight: menuLayout.maxHeight }}
    >
      {translateMenuFor === message.id ? (
        <>
          <button
            type="button"
            onClick={() => setTranslateMenuFor(null)}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs font-medium text-(--text-secondary) transition-colors hover:bg-(--surface-hover)"
          >
            <ArrowLeft aria-hidden="true" size={15} />
            <span>{t("Translate into")}</span>
          </button>

          {translateMenuLanguages().map((language) => (
            <button
              key={language}
              type="button"
              lang={language}
              onClick={() => handleTranslate(message, language)}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs text-(--text-primary) transition-colors hover:bg-(--surface-hover)"
            >
              {LANGUAGE_LABELS[language]}
            </button>
          ))}
        </>
      ) : (
      <>

      {/* ========================================================
       * REPLY
       * ======================================================== */}

      <button
        type="button"
        onClick={() => {
          setReplyingTo(message);
          setActiveMessageId(null);
          setReactionMessageId(null);
        }}
        className="
          flex
          w-full
          items-center
          gap-2
          rounded-lg
          px-3
          py-2.5
          text-left
          text-xs
          text-(--text-primary)
          transition-all
          duration-150
          hover:bg-(--surface-hover)
          hover:translate-x-px
        "
      >
        <Reply aria-hidden="true" size={15} />

        <span>
          {t("Reply")}
        </span>
      </button>


      {/* ========================================================
       * REACT
       * ======================================================== */}

      <button
        type="button"
        onClick={() => {
          setReactionMessageId((current) =>
            current === message.id
              ? null
              : message.id,
          );
        }}
        className="
          flex
          w-full
          items-center
          gap-2
          rounded-lg
          px-3
          py-2.5
          text-left
          text-xs
          text-(--text-primary)
          transition-all
          duration-150
          hover:bg-(--surface-hover)
          hover:translate-x-px
        "
      >
        <Heart aria-hidden="true" size={15} />

        <span>
          {t("React")}
        </span>
      </button>

      {/* ========================================================
 * EDIT
 * ======================================================== */}

{isMine && !message.sticker && !message.gifUrl && !message.poll && !message.callInfo && !message.location && (
  <button
    type="button"
    onClick={() => {
      handleStartEdit(message);
    }}
    className="
      flex
      w-full
      items-center
      gap-2
      rounded-lg
      px-3
      py-2.5
      text-left
      text-xs
      text-(--text-primary)
      transition-colors
      hover:bg-(--surface-hover)
    "
  >
    <Pencil aria-hidden="true" size={15} />

    <span>
      {t("Edit")}
    </span>
  </button>
)}

  {isMine && (
  <button
    type="button"
    onClick={() => {
  setDeletingMessageId(message.id);
  setActiveMessageId(null);
}}
    className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-red-500 transition hover:bg-red-500/10"
  >
    <Trash2 aria-hidden="true" size={15} />
    <span>{t("Delete")}</span>
  </button>
)}


      {/* ========================================================
       * PIN / FORWARD
       * ======================================================== */}

      {onPinMessage && !message.deleted && (
        <button
          type="button"
          onClick={() => {
            onPinMessage(message.id, !message.pinnedAt);
            setActiveMessageId(null);
          }}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs text-(--text-primary) transition-colors hover:bg-(--surface-hover)"
        >
          <Pin aria-hidden="true" size={15} />
          <span>{message.pinnedAt ? t("Unpin") : t("Pin")}</span>
        </button>
      )}

      {onForwardMessage && !message.deleted && !message.poll && !message.callInfo && (
        <button
          type="button"
          onClick={() => {
            onForwardMessage(message);
            setActiveMessageId(null);
          }}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs text-(--text-primary) transition-colors hover:bg-(--surface-hover)"
        >
          <Forward aria-hidden="true" size={15} />
          <span>{t("Forward")}</span>
        </button>
      )}

      {onSaveGifFromMessage && !isMine && !message.deleted && (message.gifUrl || isGifImageUrl(message.imageUrl)) && (
        <button
          type="button"
          onClick={() => {
            onSaveGifFromMessage(message);
            setActiveMessageId(null);
          }}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs text-(--text-primary) transition-colors hover:bg-(--surface-hover)"
        >
          <ImagePlus aria-hidden="true" size={15} />
          <span>{t("Save GIF")}</span>
        </button>
      )}

      {onStarMessage && !message.deleted && (
        <button
          type="button"
          onClick={() => {
            onStarMessage(message.id, !starredMessageIds?.has(message.id));
            setActiveMessageId(null);
          }}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs text-(--text-primary) transition-colors hover:bg-(--surface-hover)"
        >
          <Star aria-hidden="true" size={15} fill={starredMessageIds?.has(message.id) ? "currentColor" : "none"} />
          <span>{starredMessageIds?.has(message.id) ? t("Unstar") : t("Star")}</span>
        </button>
      )}

      {onReportMessage && !isMine && !message.deleted && !message.callInfo && (
        <button
          type="button"
          onClick={() => {
            onReportMessage(message);
            setActiveMessageId(null);
          }}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs text-red-400 transition-colors hover:bg-red-500/10"
        >
          <Flag aria-hidden="true" size={15} />
          <span>{t("Report")}</span>
        </button>
      )}

      {canTranslate && message.text.trim() && !message.deleted && !message.poll && !message.callInfo && !message.location && (
        <button
          type="button"
          onClick={() =>
            translationOf(message)?.state === "shown" ? handleHideTranslation(message) : setTranslateMenuFor(message.id)
          }
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs text-(--text-primary) transition-colors hover:bg-(--surface-hover)"
        >
          <Languages aria-hidden="true" size={15} />
          <span>{translationOf(message)?.state === "shown" ? t("Hide translation") : t("Translate")}</span>
        </button>
      )}

      {/* ========================================================
       * COPY
       * ======================================================== */}

      <button
        type="button"
        onClick={() => {
          navigator.clipboard
            ?.writeText(message.text)
            .catch(() => undefined);

          setActiveMessageId(null);
          setReactionMessageId(null);
        }}
        className="
          flex
          w-full
          items-center
          gap-2
          rounded-lg
          px-3
          py-2.5
          text-left
          text-xs
          text-(--text-primary)
          transition-all
          duration-150
          hover:bg-(--surface-hover)
          hover:translate-x-px
        "
      >
        <span>⧉</span>

        <span>
          {t("Copy")}
        </span>
      </button>

      </>
      )}
    </div>
  )}


  {/* ==========================================================
 * ឧបករណ៍ជ្រើសប្រតិកម្មរហ័ស
   *
 * បង្ហាញនៅពេលអ្នកប្រើជ្រើសប្រតិកម្ម។
   * ========================================================== */}

  {reactionMessageId === message.id && (
    <div
      className={[
        "absolute z-60",
        menuLayout.placement === "up" ? "bottom-9" : "top-9",
        "flex items-center gap-1",
        "rounded-xl border",
        "border-(--border)",
        "bg-(--surface)",
        "p-1.5 shadow-xl",

        isMine
          ? "right-0"
          : "left-0",

        /* ទូរស័ព្ទ៖ រក្សាឧបករណ៍ជ្រើសនៅក្នុងអេក្រង់ */
        "max-w-[calc(100vw-2rem)]",
      ].join(" ")}
    >

      {quickReactions.map((emoji) => (
        <button
          key={emoji}
          type="button"
          onClick={() => {
            handleReaction(
              message.id,
              emoji,
            );

            setReactionMessageId(null);
            setActiveMessageId(null);
          }}
          aria-label={t("React {emoji}", { emoji })}
          title={t("React {emoji}", { emoji })}
          className="
            flex
            h-8
            w-8
            shrink-0
            items-center
            justify-center
            rounded-lg
            text-base
            transition-transform
            hover:scale-110
            hover:bg-(--surface-hover)
            active:scale-95
          "
        >
          {emoji}
        </button>
      ))}

    </div>
  )}

</div>

        </div>

        {seenBy?.messageId === message.id && seenBy.names.length > 0 && (
          <p
            className="basis-full pt-0.5 pr-1 text-right text-[11px] text-(--text-muted)"
            title={seenBy.names.join(", ")}
          >
            {seenBy.total > 1 && seenBy.names.length >= seenBy.total
              ? t("Seen by everyone")
              : t("Seen by {names}", {
                  names: `${seenBy.names.slice(0, 3).join(", ")}${
                    seenBy.names.length > 3 ? ` +${seenBy.names.length - 3}` : ""
                  }`,
                })}
          </p>
        )}
      </div>
    );
}))}


</div>

{/* ============================================================
 * រមូរទៅខាងក្រោម
 * ============================================================ */}
 
{showScrollButton && (
  <button
    type="button"
    onClick={() => {
      messagesEndRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "end",
      });

      setNewMessageCount(0);
      setShowScrollButton(false);
    }}
    aria-label={t("Scroll to the newest message")}
    title={t("Scroll to the newest message")}
    className="
      sticky
      bottom-5
      z-40
      self-end
      flex
      min-h-9
      items-center
      gap-2
      rounded-full
      border
      border-(--border)
      bg-(--surface)
      px-3
      text-xs
      font-medium
      text-(--text-primary)
      shadow-lg
      transition-all
      animate-in
      fade-in
      slide-in-from-bottom-2
      duration-200
      hover:bg-(--surface-hover)
    "
  >
    <ArrowDown aria-hidden="true" size={18} />

    {newMessageCount > 0 && (
      <span>
        {tn(newMessageCount, "{n} new message", "{n} new messages")}
      </span>
    )}
  </button>
)}

{isTyping && (
  <div className="mt-2 flex items-end gap-3">

    <Avatar
      src={conversationAvatarUrl ?? undefined}
      fallback={displayFallback}
      size="sm"
      online={isRemoteOnline}
    />

    <div>

      <p className="mb-1 text-xs text-[var(--text-secondary)]">
        {displayName}
      </p>

      <div
        className="
          flex
          items-center
          gap-1.5
          rounded-2xl
          rounded-bl-md
          bg-(--surface)
          px-4
          py-3
        "
      >

        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-(--text-muted)" />

        <span
          className="
            h-1.5
            w-1.5
            animate-bounce
            rounded-full
            bg-(--text-muted)
            [animation-delay:100ms]
          "
        />

        <span
          className="
            h-1.5
            w-1.5
            animate-bounce
            rounded-full
            bg-(--text-muted)
            [animation-delay:200ms]
          "
        />

      </div>

    </div>

  </div>
)}

                    <div ref={messagesEndRef} />

        </div>

      </div>

      <ScheduledMessagesBar items={scheduled.items} onSendNow={scheduled.sendNow} onCancel={scheduled.cancel} />

      {/* ============================================================
 * ការមើលជាមុននៃការឆ្លើយតប
 * ============================================================ */}

{replyingTo && (
  <div
      className="
  shrink-0
  border-t
  border-(--border)
  bg-(--surface)
  px-4
  py-3
"
  >
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-(--primary)">
          {t("Replying to {name}", {
            name: replyingTo.sender === "me" ? t("yourself") : displayName,
          })}
        </p>

        <p className="mt-0.5 truncate text-xs text-(--text-secondary)">
          {replyingTo.text}
        </p>
      </div>

      <button
        type="button"
        onClick={() => setReplyingTo(null)}
        aria-label={t("Cancel reply")}
        title={t("Cancel reply")}
        className="
  flex
  h-7
  w-7
  shrink-0
  items-center
  justify-center
  rounded-full
  text-sm
  text-(--text-muted)
  transition-all
  duration-150
  hover:bg-(--surface-hover)
  hover:text-(--text-primary)
  hover:scale-105
  active:scale-95
"
      >
        <X aria-hidden="true" size={16} />
      </button>
    </div>
  </div>
)}

      <MessageComposer
  draftKey={conversationId}
  onSendMessage={handleComposerSendMessage}
  onTypingChange={onTypingChange}
  onSelectFile={onSelectFile}
  onSendVoice={onSendVoice ? handleComposerSendVoice : undefined}
  onError={onError}
  mentionCandidates={composerMentionCandidates}
  onSendSticker={onSendSticker}
  onSendGif={onSendGif}
  onSendMyGif={onSendMyGif}
  onSaveGif={onSaveGif}
  onSendLocation={onSendLocation}
  canAttach={canAttach}
  onCreatePoll={isGroup ? onCreatePoll : undefined}
  onScheduleMessage={canSchedule ? scheduled.schedule : undefined}
/>

{/* ============================================================
    ប្រអប់បញ្ជាក់ការលុបសារ
    បង្ហាញតែបន្ទាប់ពីអ្នកប្រើចុចលុប។
============================================================ */}
{deletingMessageId && (
  <div className="fixed inset-0 z-100 flex items-center justify-center bg-black/50 px-4">
    <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#171322] p-5 shadow-2xl">
      <h3 className="text-lg font-semibold text-white">
        {t("Delete this message?")}
      </h3>

      <p className="mt-2 text-sm text-white/60">
        {t("Are you sure you want to delete this message?")}
      </p>

      <div className="mt-5 flex justify-end gap-3">
        {/* បោះបង់ */}
        <button
          type="button"
          onClick={() => {
            setDeletingMessageId(null);
          }}
          className="rounded-xl px-4 py-2 text-sm font-medium text-white/70 transition hover:bg-white/10 hover:text-white"
        >
          {t("Cancel")}
        </button>

        {/* បញ្ជាក់ការលុប */}
        <button
          type="button"
          onClick={() => {
            onDeleteMessage(deletingMessageId);
            setDeletingMessageId(null);
          }}
          className="rounded-xl bg-red-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-600"
        >
          {t("Delete")}
        </button>
      </div>
    </div>
  </div>
)}

  {/* ============================================================
 * IMAGE LIGHTBOX
 * ============================================================ */}

{selectedImageUrl && (
  <div
    className="
      fixed
      inset-0
      z-200
      flex
      items-center
      justify-center
      bg-black/80
      p-4
      backdrop-blur-sm
    "
    onClick={() => {
      setSelectedImageUrl(null);
    }}
  >
    {/* ========================================================
     * CLOSE BUTTON
     * ======================================================== */}

    <button
      type="button"
      aria-label={t("Close image preview")}
      title={t("Close")}
      onClick={() => {
        setSelectedImageUrl(null);
      }}
      className="
        absolute
        right-4
        top-4
        z-10
        flex
        h-10
        w-10
        items-center
        justify-center
        rounded-full
        bg-black/60
        text-2xl
        text-white
        transition
        hover:bg-black/80
        active:scale-95
      "
    >
      <X aria-hidden="true" size={22} />
    </button>

    {/* ========================================================
     * FULL IMAGE
     * ======================================================== */}

    {/* Full-size lightbox of a user upload (unknown dimensions). */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img
      src={selectedImageUrl}
      alt={t("Full size shared image")}
      className="
        max-h-[90vh]
        max-w-[95vw]
        rounded-xl
        object-contain
        shadow-2xl
      "
      onClick={(event) => {
        event.stopPropagation();
      }}
    />
  </div>
)}

    </section>
  );
}
