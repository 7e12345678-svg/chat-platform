"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronDown, LifeBuoy } from "lucide-react";

import { t } from "@/lib/i18n";
import { apiRequest, formatPostTime } from "@/lib/posts-client";
import {
  MAX_SUPPORT_LENGTH,
  SUPPORT_STATUSES,
  SUPPORT_TOPICS,
  type SupportRequest,
  type SupportTopic,
} from "@/lib/support-shared";

const questions = () => [
  {
    question: t("I don't get notifications"),
    answer: t("Open Notifications and turn on Push notifications. If it can't be turned on, the steps for your device are shown there."),
  },
  {
    question: t("I hear no sound"),
    answer: t("Turn off silent mode and turn up the volume. Then open Notifications and try the test buttons."),
  },
  {
    question: t("Someone bothers me"),
    answer: t("You can block them in the chat's info, or report a message. Under “Who can message me” you can choose friends only."),
  },
  {
    question: t("How do I keep my account safe?"),
    answer: t("Turn on two-factor login under Security, and sign out devices you don't know."),
  },
];

const FIELD =
  "w-full rounded-lg border border-(--border) bg-(--background) px-3 py-2 text-base text-(--text-primary) outline-none focus:border-(--primary) focus:ring-2 focus:ring-(--primary)/20 sm:text-sm";

/** Common questions, a message to the admins, and their answers. */
export function SupportSettings({ open = false }: { open?: boolean }) {
  const [isOpen, setIsOpen] = useState(open);
  const sectionRef = useRef<HTMLElement>(null);

  // Opened by the "you got an answer" notification: go straight to it.
  useEffect(() => {
    if (open) sectionRef.current?.scrollIntoView?.({ block: "start" });
  }, [open]);

  return (
    <section ref={sectionRef} className="border-t border-(--border) p-5" aria-label={t("Help & support")}>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((value) => !value)}
        className="flex w-full items-center gap-3 text-left"
      >
        <LifeBuoy aria-hidden="true" size={18} className="shrink-0 text-(--primary)" />
        <span className="flex-1">
          <span className="block text-sm text-(--text-primary)">{t("Help & support")}</span>
          <span className="block text-xs text-(--text-muted)">{t("Common questions, and a message to the admins")}</span>
        </span>
        <ChevronDown aria-hidden="true" size={18} className={`text-(--text-muted) transition-transform ${isOpen ? "rotate-180" : ""}`} />
      </button>

      {isOpen && <SupportContent />}
    </section>
  );
}

function SupportContent() {
  const [requests, setRequests] = useState<SupportRequest[]>([]);
  const [topic, setTopic] = useState<SupportTopic>("question");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    void apiRequest<SupportRequest[]>("/api/support", { cache: "no-store" }, "Could not load your messages").then((result) => {
      if (!active) return;
      if (result.ok) setRequests((mine) => [...mine, ...result.data.filter(({ id }) => !mine.some((item) => item.id === id))]);
      else setError(result.message);
    });

    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    setSent(false);
    setError(null);

    const result = await apiRequest<SupportRequest>(
      "/api/support",
      { method: "POST", body: JSON.stringify({ topic, message: message.trim() }) },
      "Could not send your message",
    );

    setSending(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setRequests((mine) => [result.data, ...mine]);
    setMessage("");
    setSent(true);
  };

  return (
    <div className="mt-4 space-y-5">
      <div className="space-y-1">
        {questions().map(({ question, answer }) => (
          <details key={question} className="rounded-lg bg-(--background) px-3 py-2 text-sm">
            <summary className="cursor-pointer text-(--text-primary)">{question}</summary>
            <p className="pt-1 text-(--text-secondary)">{answer}</p>
          </details>
        ))}
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-3">
        <div className="space-y-1.5">
          <label htmlFor="support-topic" className="text-xs font-medium text-(--text-secondary)">
            {t("What is it about?")}
          </label>
          <select id="support-topic" value={topic} onChange={(event) => setTopic(event.target.value as SupportTopic)} className={FIELD}>
            {SUPPORT_TOPICS.map(({ id, label }) => (
              <option key={id} value={id}>
                {t(label)}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="support-message" className="text-xs font-medium text-(--text-secondary)">
            {t("Your message")}
          </label>
          <textarea
            id="support-message"
            rows={4}
            value={message}
            maxLength={MAX_SUPPORT_LENGTH}
            onChange={(event) => {
              setMessage(event.target.value);
              setSent(false);
            }}
            className={FIELD}
          />
          <p className="text-xs text-(--text-muted)">
            {t("Only the admins read this. The name of your browser is sent along. Never write your password.")}
          </p>
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        {sent && (
          <p role="status" className="text-sm text-(--success)">
            {t("Sent. You'll find the answer here.")}
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={sending || !message.trim()}
            className="rounded-xl bg-(--primary) px-4 py-2 text-sm font-medium text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sending ? t("Sending…") : t("Send")}
          </button>
        </div>
      </form>

      {requests.length > 0 && (
        <ul aria-label={t("Your messages")} className="space-y-2">
          {requests.map((request) => (
            <li key={request.id} className="space-y-2 rounded-lg border border-(--border) p-3 text-sm">
              <p className="flex justify-between gap-2 text-xs text-(--text-muted)">
                <span>{t(SUPPORT_STATUSES.find(({ id }) => id === request.status)?.label ?? request.status)}</span>
                <span>{formatPostTime(request.createdAt)}</span>
              </p>
              <p className="whitespace-pre-wrap break-words text-(--text-primary)">{request.message}</p>
              {request.reply && (
                <p className="whitespace-pre-wrap break-words border-l-4 border-(--primary) pl-3 text-(--text-primary)">{request.reply}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
