"use client";

import Image from "next/image";

import { GifMaker, LocationDialog, PollDialog, StickerPicker } from "@/components/app/parts";
import type { MessageLocation } from "@/lib/chat/location";
import { ArrowUp, ChartBar, FileText, MapPin, Mic, Paperclip, SendHorizontal, Smile, Sticker, Trash2, X } from "lucide-react";

import {
  ATTACHMENT_ACCEPT,
  formatFileSize,
  isImageType,
  validateAttachment,
} from "@/lib/chat/attachments";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";

import { Avatar } from "@/components/ui/Avatar";
import { formatAudioTime } from "@/components/chat/AudioPlayer";
import type { PollInput } from "@/lib/chat/rich";
import { getInitial } from "@/lib/profiles/profile";
import { canShrink } from "@/lib/shrink-photo";
import {
  MAX_VOICE_DURATION_MS,
  useVoiceRecorder,
} from "@/lib/chat/voice-recorder";
import { t } from "@/lib/i18n";

/** Someone who can be @mentioned (group members). */
export interface MentionCandidate {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
}

const MAX_MENTION_SUGGESTIONS = 6;

/**
 * The "@query" being typed just before the cursor, if any.
 * start = index of the "@".
 */
export function detectMentionQuery(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const match = /(^|\s)@([a-z0-9_]{0,20})$/i.exec(text.slice(0, caret));

  return match
    ? { start: caret - match[2].length - 1, query: match[2].toLowerCase() }
    : null;
}

export function filterMentionCandidates(
  candidates: MentionCandidate[],
  query: string,
): MentionCandidate[] {
  return candidates
    .filter(
      (candidate) =>
        candidate.username.toLowerCase().startsWith(query) ||
        candidate.displayName.toLocaleLowerCase().includes(query),
    )
    .slice(0, MAX_MENTION_SUGGESTIONS);
}

/* ============================================================
 * TYPES
 * ============================================================ */

export interface MessageComposerProps {
  onSendMessage: (
    message: string,
    file?: File,
  ) => void;
  onTypingChange?: (
    isTyping: boolean,
  ) => void;
  onSelectFile?: (
    file: File,
  ) => void;
  /** Send a recorded voice message. Without it, no mic button. */
  onSendVoice?: (file: File, durationMs: number) => void;
  /** Show an error (e.g. microphone blocked). */
  onError?: (message: string) => void;
  /** Group members for @mention suggestions. */
  mentionCandidates?: MentionCandidate[];
  /** Send a sticker. Without it, no sticker button. */
  onSendSticker?: (sticker: string) => void;
  /** Send a Tenor GIF. */
  onSendGif?: (url: string) => void;
  /** Send one of my own GIFs. With onSendGif or this, there is a GIF tab. */
  onSendMyGif?: (gifId: string) => void;
  /** Keep a GIF made here (and send it when `send`). Resolves to an error or null. Without it, no GIF maker. */
  onSaveGif?: (gif: Blob, send: boolean) => Promise<string | null>;
  /** Send my current location. Resolves to an error or null. Without it, no button. */
  onSendLocation?: (location: MessageLocation) => Promise<string | null>;
  /** Create a poll (groups). Resolves to an error or null. */
  onCreatePoll?: (input: PollInput) => Promise<string | null>;
  /** Photos and files can be attached (default). */
  canAttach?: boolean;
}

/* ============================================================
 * CONSTANTS
 * ============================================================ */

const MIN_TEXTAREA_HEIGHT = 44;
const MAX_TEXTAREA_HEIGHT = 140;


const emojis = [
  "😀",
  "😂",
  "😍",
  "👍",
  "❤️",
  "🎉",
  "🔥",
  "🙏",
  "🫢",
  "😞",
  "💋",
  "🙁",
  "😏",
  "👀",
  "👽",
  "🥶",
  "🤯",
  "😱",
  "😴",
  "🤩",
  "🫶🏻",
  "🙀",
  "😽",
  "🫩",
  "🙄",
  "😯",
  "🩷",
  "🧡",
  "💛",
  "💚",
  "🩵",
  "💙",
  "💜",
  "🖤",
  "🩶",
  "🤍",
  "🤎",
  "💔",
  "❤️‍🔥",
  "❤️‍🩹",
  "💞",
  "💗",
  "💖",
  "😹",
  "🥺",
  "🌱",
  "🌿",
  "☘️",
  "🍀",
  "💧",
  "🌨",
  "⛈",
  "🌏",
];

/* ============================================================
 * COMPONENT
 * ============================================================ */

const TYPING_IDLE_TIMEOUT = 1500;

export function MessageComposer({
  onSendMessage,
  onTypingChange,
  onSelectFile,
  onSendVoice,
  onError,
  mentionCandidates = [],
  onSendSticker,
  onSendGif,
  onSendMyGif,
  onSaveGif,
  onSendLocation,
  onCreatePoll,
  canAttach = true,
}: MessageComposerProps) {
  const [showStickers, setShowStickers] = useState(false);
  const [showGifMaker, setShowGifMaker] = useState(false);
  const [showPollDialog, setShowPollDialog] = useState(false);
  const [showLocationDialog, setShowLocationDialog] = useState(false);
  /* ----------------------------------------------------------
   * STATE
   * ---------------------------------------------------------- */

  const [message, setMessage] = useState("");
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  /* ---------- @mentions ---------- */
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);

  const mentionSuggestions = mention
    ? filterMentionCandidates(mentionCandidates, mention.query)
    : [];
  const isMentionOpen = mentionSuggestions.length > 0;

  /* ---------- voice messages ---------- */
  const recorder = useVoiceRecorder();

  /* ----------------------------------------------------------
   * REFS
   * ---------------------------------------------------------- */

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const emojiPickerRef = useRef<HTMLDivElement | null>(null);

  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  /**
   * Whether the parent was last told "typing = true".
   * Used so typing events are only sent when the state changes,
   * not on every keystroke.
   */
  const isTypingRef = useRef(false);

  /* ----------------------------------------------------------
   * AUTO-GROW TEXTAREA
   * ---------------------------------------------------------- */

  const resizeTextarea = () => {
    const textarea = textareaRef.current;

    if (!textarea) {
      return;
    }

    textarea.style.height = "auto";

    const nextHeight = Math.min(
      Math.max(textarea.scrollHeight, MIN_TEXTAREA_HEIGHT),
      MAX_TEXTAREA_HEIGHT,
    );

    textarea.style.height = `${nextHeight}px`;

    textarea.style.overflowY =
      textarea.scrollHeight > MAX_TEXTAREA_HEIGHT ? "auto" : "hidden";
  };

  /* ----------------------------------------------------------
   * TYPING EVENTS
   *
   * markTyping: send "true" once, then (re)start the idle timer.
   * stopTyping: cancel the timer and send "false" once.
   * ---------------------------------------------------------- */

  const clearTypingTimer = () => {
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
  };

  const stopTyping = () => {
    clearTypingTimer();

    if (isTypingRef.current) {
      isTypingRef.current = false;
      onTypingChange?.(false);
    }
  };

  const markTyping = () => {
    if (!isTypingRef.current) {
      isTypingRef.current = true;
      onTypingChange?.(true);
    }

    clearTypingTimer();

    typingTimeoutRef.current = setTimeout(() => {
      typingTimeoutRef.current = null;
      isTypingRef.current = false;
      onTypingChange?.(false);
    }, TYPING_IDLE_TIMEOUT);
  };

  /* ----------------------------------------------------------
   * CLEAR SELECTED IMAGE
   *
   * The preview URL is revoked by the cleanup effect below,
   * so it is not revoked here.
   * ---------------------------------------------------------- */

  const clearSelectedFile = () => {
    setSelectedFile(null);
    setPreviewUrl(null);
  };

  /* ==========================================================
   * SEND MESSAGE
   *
   * Supports:
   * - Text message
   * - Image message
   * - Image + text
   * ========================================================== */

  const handleSend = () => {
    const trimmedMessage = message.trim();

    // Prevent sending when both text and image are empty.
    if (!trimmedMessage && !selectedFile) {
      return;
    }

    onSendMessage(trimmedMessage, selectedFile ?? undefined);

    setMessage("");
    clearSelectedFile();
    setShowEmojiPicker(false);
    stopTyping();
  };

  /* ==========================================================
   * SELECT IMAGE
   *
   * IMPORTANT:
   * Do NOT upload here.
   * Only create a local preview.
   * Upload happens when user presses Send.
   * ========================================================== */

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    // Allow selecting the same file again.
    event.target.value = "";

    if (!file) {
      return;
    }

    /* --------------------------------------------------------
     * Validate type and size (images 5 MB, files 10 MB). A big
     * camera photo is fine: it is made smaller when it's sent.
     * -------------------------------------------------------- */

    const validationError = canShrink(file) ? null : validateAttachment(file);

    if (validationError) {
      alert(validationError);
      return;
    }

    /* --------------------------------------------------------
     * Images get a local preview URL (revoked by the cleanup
     * effect); other files show their name and size.
     * -------------------------------------------------------- */

    setSelectedFile(file);
    setPreviewUrl(isImageType(file.type) ? URL.createObjectURL(file) : null);

    /* --------------------------------------------------------
     * Parent should ONLY observe/log the file here.
     * It must NOT upload it.
     * -------------------------------------------------------- */

    onSelectFile?.(file);
  };

  /* ----------------------------------------------------------
   * INPUT CHANGE
   * ---------------------------------------------------------- */

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value;

    setMessage(value);

    if (mentionCandidates.length > 0) {
      setMention(detectMentionQuery(value, event.target.selectionStart ?? value.length));
      setMentionIndex(0);
    }

    if (value.trim()) {
      markTyping();
    } else {
      // Empty input stops typing immediately.
      stopTyping();
    }

    resizeTextarea();
  };

  /* ----------------------------------------------------------
   * KEYBOARD HANDLER
   *
   * Enter       → Send
   * Shift+Enter → New line
   *
   * Enter while an IME is composing text only confirms the
   * composition, so it must not send.
   * ---------------------------------------------------------- */

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isMentionOpen && !event.nativeEvent.isComposing) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setMentionIndex(
          (current) =>
            (current + step + mentionSuggestions.length) % mentionSuggestions.length,
        );
        return;
      }

      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        insertMention(mentionSuggestions[Math.min(mentionIndex, mentionSuggestions.length - 1)]);
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        setMention(null);
        return;
      }
    }

    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      handleSend();
    }
  };

  /* ----------------------------------------------------------
   * INSERT @MENTION
   * Replaces "@que" before the cursor with "@username ".
   * ---------------------------------------------------------- */
  const insertMention = (candidate: MentionCandidate | undefined) => {
    if (!candidate || !mention) {
      return;
    }

    const textarea = textareaRef.current;
    const caret = textarea?.selectionStart ?? message.length;
    const inserted = `@${candidate.username} `;
    const nextMessage =
      message.slice(0, mention.start) + inserted + message.slice(caret);
    const nextCursor = mention.start + inserted.length;

    setMessage(nextMessage);
    setMention(null);
    markTyping();

    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(nextCursor, nextCursor);
    });
  };

  /* ----------------------------------------------------------
   * VOICE MESSAGE
   * ---------------------------------------------------------- */
  const handleStartRecording = async () => {
    stopTyping();
    const error = await recorder.start();

    if (error) {
      onError?.(error);
    }
  };

  const handleSendVoice = async () => {
    const recorded = await recorder.stop();

    if (recorded) {
      onSendVoice?.(recorded.file, recorded.durationMs);
    }
  };

  // Stop and send automatically at the length limit.
  const reachedVoiceLimit =
    recorder.isRecording && recorder.elapsedMs >= MAX_VOICE_DURATION_MS;

  // Runs once per limit hit, with the latest recording.
  const sendVoiceAtLimit = useEffectEvent(() => {
    void handleSendVoice();
  });

  useEffect(() => {
    if (reachedVoiceLimit) {
      sendVoiceAtLimit();
    }
  }, [reachedVoiceLimit]);

  /* ----------------------------------------------------------
   * ADD EMOJI
   *
   * Inserts the emoji at the cursor, keeps focus in the
   * textarea, and restarts the typing idle timer.
   * ---------------------------------------------------------- */

  const handleAddEmoji = (emoji: string) => {
    const textarea = textareaRef.current;

    const selectionStart = textarea?.selectionStart ?? message.length;
    const selectionEnd = textarea?.selectionEnd ?? message.length;

    const nextMessage =
      message.slice(0, selectionStart) + emoji + message.slice(selectionEnd);

    const nextCursor = selectionStart + emoji.length;

    setMessage(nextMessage);
    setShowEmojiPicker(false);
    markTyping();

    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(nextCursor, nextCursor);
    });
  };

  /* ----------------------------------------------------------
   * RESET TEXTAREA HEIGHT
   * ---------------------------------------------------------- */

  useEffect(() => {
    resizeTextarea();
  }, [message]);

  /* ----------------------------------------------------------
   * CLEAR TYPING TIMER ON UNMOUNT
   * ---------------------------------------------------------- */

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = null;
      }
    };
  }, []);

  /* ----------------------------------------------------------
   * CLOSE EMOJI PICKER ON OUTSIDE CLICK / ESCAPE
   * ---------------------------------------------------------- */

  useEffect(() => {
    if (!showEmojiPicker) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (
        emojiPickerRef.current &&
        !emojiPickerRef.current.contains(event.target as Node)
      ) {
        setShowEmojiPicker(false);
      }
    };

    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowEmojiPicker(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [showEmojiPicker]);

  /* ==========================================================
   * CLEANUP IMAGE PREVIEW URL
   *
   * Single owner of URL.revokeObjectURL: runs when the preview
   * URL changes (new image, removed, sent) and on unmount.
   * ========================================================== */

  useEffect(() => {
    if (!previewUrl) {
      return;
    }

    return () => {
      URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  /* ==========================================================
   * RENDER
   * ========================================================== */

  return (
    <div className="shrink-0 border-t border-(--border) bg-(--surface) px-2 py-2.5 sm:px-4">
      <div className="flex flex-col gap-2">

        {/* ============================================================
 * IMAGE PREVIEW
 * ============================================================ */}

{selectedFile && previewUrl && (
  <div className="flex items-end gap-2.5">
    <div
      className="
        relative
        w-fit
        overflow-hidden
        rounded-2xl
        border
        border-(--border)
        bg-(--background)
        p-1
        shadow-sm
      "
    >
      <Image
        src={previewUrl}
        alt={t("Image preview")}
        width={128}
        height={128}
        unoptimized
        className="
          h-28
          w-28
          rounded-xl
          object-cover
          sm:h-32
          sm:w-32
        "
      />

      {/* ------------------------------------------------------
       * REMOVE PREVIEW
       * ------------------------------------------------------ */}

      <button
        type="button"
        onClick={clearSelectedFile}
        aria-label={t("Remove image")}
        title={t("Remove image")}
        className="
          absolute
          right-2
          top-2
          flex
          h-7
          w-7
          items-center
          justify-center
          rounded-full
          bg-black/70
          text-sm
          text-white
          transition
          hover:bg-black/90
        "
      >
        <X aria-hidden="true" size={14} />
      </button>
    </div>

    <p className="mt-1.5 max-w-40 truncate text-[10px] text-(--text-muted)">
      {selectedFile.name}
    </p>
  </div>
)}

        {/* ============================================================
         * FILE PREVIEW (non-image attachments)
         * ============================================================ */}

        {selectedFile && !previewUrl && (
          <div className="flex w-fit max-w-full items-center gap-3 rounded-xl border border-(--border) bg-(--background) py-2 pr-2 pl-3">
            <FileText aria-hidden="true" size={20} className="shrink-0 text-(--primary)" />
            <span className="min-w-0">
              <span className="block max-w-56 truncate text-sm text-(--text-primary)">
                {selectedFile.name}
              </span>
              <span className="block text-xs text-(--text-muted)">
                {formatFileSize(selectedFile.size)}
              </span>
            </span>
            <button
              type="button"
              onClick={clearSelectedFile}
              aria-label={t("Remove file")}
              className="flex h-7 w-7 items-center justify-center rounded-full text-(--text-muted) hover:bg-(--surface-hover)"
            >
              <X aria-hidden="true" size={16} />
            </button>
          </div>
        )}

        {/* ----------------------------------------------------
         * CONTROLS ROW: attach · input · send
         * ---------------------------------------------------- */}

        {recorder.isRecording ? (
          <div className="flex items-center gap-2" role="group" aria-label={t("Recording voice message")}>
            <button
              type="button"
              onClick={recorder.cancel}
              aria-label={t("Cancel recording")}
              title={t("Cancel")}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg text-red-400 transition hover:bg-red-500/10"
            >
              <Trash2 aria-hidden="true" size={20} />
            </button>

            <div className="flex h-11 min-w-0 flex-1 items-center gap-3 rounded-2xl border border-(--border) bg-(--background) px-4">
              <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
              <span className="text-sm tabular-nums text-(--text-primary)" aria-live="polite">
                {formatAudioTime(recorder.elapsedMs / 1000)}
              </span>
              <span className="truncate text-xs text-(--text-muted)">
                Recording… max {MAX_VOICE_DURATION_MS / 60000} min
              </span>
            </div>

            <button
              type="button"
              onClick={() => void handleSendVoice()}
              aria-label={t("Send voice message")}
              title={t("Send voice message")}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-(--primary) text-lg text-white transition hover:brightness-110 active:scale-95"
            >
              <ArrowUp aria-hidden="true" size={20} />
            </button>
          </div>
        ) : (
        <div className="relative flex items-end gap-1 sm:gap-2">
        {/* Phones: tighter gaps, so "Type a message…" fits on one line. */}
        {/* ----------------------------------------------------
         * @MENTION SUGGESTIONS
         * ---------------------------------------------------- */}
        {isMentionOpen && (
          <div
            role="listbox"
            aria-label={t("Mention someone")}
            className="absolute bottom-full left-12 z-50 mb-2 w-64 overflow-hidden rounded-xl border border-(--border) bg-(--surface) py-1 shadow-xl"
          >
            {mentionSuggestions.map((candidate, index) => (
              <button
                key={candidate.id}
                type="button"
                role="option"
                aria-selected={index === mentionIndex}
                onMouseDown={(event) => {
                  // Keep focus in the textarea.
                  event.preventDefault();
                  insertMention(candidate);
                }}
                className={[
                  "flex w-full items-center gap-2.5 px-3 py-2 text-left",
                  index === mentionIndex ? "bg-(--surface-active)" : "hover:bg-(--surface-hover)",
                ].join(" ")}
              >
                <Avatar
                  src={candidate.avatarUrl ?? undefined}
                  alt={candidate.displayName}
                  fallback={getInitial(candidate.displayName)}
                  size="sm"
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm text-(--text-primary)">
                    {candidate.displayName}
                  </span>
                  <span className="block truncate text-xs text-(--text-muted)">
                    @{candidate.username}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}

        {/* ----------------------------------------------------
         * ATTACHMENT BUTTON
         * ---------------------------------------------------- */}

        {canAttach && (
          <>
            <button
              type="button"
              aria-label={t("Attach file")}
              title={t("Attach file")}
              onClick={() => fileInputRef.current?.click()}
              className="
                flex
                h-10
                w-10
                shrink-0
                items-center
                justify-center
                rounded-xl
                text-xl
                text-(--text-secondary)
                transition-all
                duration-150
                hover:scale-105
                hover:bg-(--surface-hover)
                hover:text-(--text-primary)
                active:scale-95
              "
            >
              <Paperclip aria-hidden="true" size={22} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept={ATTACHMENT_ACCEPT}
              aria-label={t("Attach image")}
              className="sr-only"
              onChange={handleFileChange}
            />
          </>
        )}

        {onCreatePoll && (
          <button
            type="button"
            aria-label={t("Create poll")}
            title={t("Create poll")}
            onClick={() => setShowPollDialog(true)}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg text-(--text-secondary) transition-all duration-150 hover:scale-105 hover:bg-(--surface-hover) active:scale-95"
          >
            <ChartBar aria-hidden="true" size={22} />
          </button>
        )}

        {onSendLocation && (
          <button
            type="button"
            aria-label={t("Send location")}
            title={t("Send location")}
            onClick={() => setShowLocationDialog(true)}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-(--text-secondary) transition-all duration-150 hover:scale-105 hover:bg-(--surface-hover) active:scale-95"
          >
            <MapPin aria-hidden="true" size={22} />
          </button>
        )}

        {/* ----------------------------------------------------
         * MESSAGE INPUT WRAPPER
         * ---------------------------------------------------- */}

        <div
          className="
            flex
            min-w-0
            flex-1
            items-end
            rounded-2xl
            border
            border-(--border)
            bg-(--background)
            px-2.5
            py-2
            transition-colors
            sm:px-3
            focus-within:border-(--primary)
            focus-within:ring-2
            focus-within:ring-(--primary)/10
          "
        >
          {/* --------------------------------------------------
           * TEXTAREA
           * -------------------------------------------------- */}

          <textarea
            ref={textareaRef}
            value={message}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            placeholder={t("Type a message...")}
            rows={1}
            aria-label={t("Message")}
            className="
              max-h-35
              min-h-11
              w-full
              min-w-0
              resize-none
              bg-transparent
              py-2
              text-[14px]
              leading-6
              text-(--text-primary)
              outline-none
              placeholder:text-(--text-muted)
            "
          />

          {/* --------------------------------------------------
           * EMOJI BUTTON + PICKER
           * -------------------------------------------------- */}

          <div ref={emojiPickerRef} className="relative mb-1 ml-1 shrink-0 sm:ml-2">
            <button
              type="button"
              onClick={() => setShowEmojiPicker((value) => !value)}
              aria-label={t("Add emoji")}
              title={t("Add emoji")}
              className="
                flex
                h-8
                w-8
                items-center
                justify-center
                rounded-lg
                text-lg
                text-(--text-secondary)
                transition-all
                duration-150
                hover:scale-105
                hover:bg-(--surface-hover)
                hover:text-(--text-primary)
                active:scale-95
              "
            >
              <Smile aria-hidden="true" size={22} />
            </button>

            {/* ------------------------------------------------
             * EMOJI PICKER
             * ------------------------------------------------ */}

            {showEmojiPicker && (
              <div
                className="
                absolute
                bottom-11
                right-0
                z-50
                grid
                w-70
                grid-cols-8
                gap-1
                rounded-xl
                border
                border-(--border)
                bg-(--surface)
                p-3
                shadow-xl
                animate-in
                fade-in
                zoom-in-95
                slide-in-from-bottom-2
                duration-150
                "
              >

                {emojis.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => handleAddEmoji(emoji)}
                    aria-label={`Add ${emoji}`}
                    className="
                      flex
                      h-8
                      w-8
                      items-center
                      justify-center
                      rounded-lg
                      text-lg
                      transition-all 
                      duration-150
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

          {onSendSticker && (
            <div className="relative mb-1 ml-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowStickers((value) => !value)}
                aria-label={t("Stickers and GIFs")}
                title={t("Stickers and GIFs")}
                aria-expanded={showStickers}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-base text-(--text-secondary) transition-all duration-150 hover:scale-105 hover:bg-(--surface-hover) hover:text-(--text-primary) active:scale-95"
              >
                <Sticker aria-hidden="true" size={20} />
              </button>
              {showStickers && (
                <StickerPicker
                  onSendSticker={onSendSticker}
                  onSendGif={onSendGif}
                  onSendMyGif={onSendMyGif}
                  onCreateGif={
                    onSaveGif
                      ? () => {
                          setShowStickers(false);
                          setShowGifMaker(true);
                        }
                      : undefined
                  }
                  onClose={() => setShowStickers(false)}
                />
              )}
            </div>
          )}
        </div>

        {/* ----------------------------------------------------
         * SEND BUTTON
         * ---------------------------------------------------- */}

        {onSendVoice && !message.trim() && !selectedFile ? (
          <button
            type="button"
            onClick={() => void handleStartRecording()}
            aria-label={t("Record voice message")}
            title={t("Record voice message")}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-(--primary) text-lg text-white transition-all duration-200 hover:-translate-y-px hover:brightness-110 hover:shadow-md active:scale-95"
          >
            <Mic aria-hidden="true" size={20} />
          </button>
        ) : (
        <button
          type="button"
          onClick={handleSend}
          disabled={!message.trim() && !selectedFile}
          aria-label={t("Send message")}
          title={t("Send message")}
          className="
            flex
            h-10
            w-10
            shrink-0
            items-center
            justify-center
            rounded-xl
            bg-(--primary)
            text-lg
            text-white
            transition-all
            duration-200
            hover:-translate-y-px
            hover:brightness-110
            hover:shadow-md
            active:translate-y-0
            active:scale-95
            disabled:cursor-not-allowed
            disabled:opacity-40
          "
        >
          <SendHorizontal aria-hidden="true" size={20} />
        </button>
        )}
        </div>
        )}
      </div>

      {/* ------------------------------------------------------
       * KEYBOARD HINT
       * ------------------------------------------------------ */}

      <div className="mt-2.5 hidden px-1 text-xs text-(--text-muted) sm:block">
        {t("Enter to send · Shift + Enter for new line")} · **bold** _italic_ `code`
      </div>

      {onCreatePoll && showPollDialog && (
        <PollDialog
          open
          onClose={() => setShowPollDialog(false)}
          onCreate={onCreatePoll}
        />
      )}

      {onSendLocation && showLocationDialog && (
        <LocationDialog onClose={() => setShowLocationDialog(false)} onSend={onSendLocation} />
      )}

      {onSaveGif && showGifMaker && (
        <GifMaker open onClose={() => setShowGifMaker(false)} onSave={onSaveGif} />
      )}
    </div>
  );
}
