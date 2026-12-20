import { z } from "zod";

/* ============================================================
 * RICH MESSAGES: stickers, GIFs, polls
 *
 * For previews and search, the message row's `content` holds a
 * short description (the sticker emoji, "GIF", "📊 question");
 * the API returns text "" for these messages and the client
 * renders the sticker / GIF / poll instead.
 * ============================================================ */

/* ---------------- stickers ---------------- */

export interface StickerPack {
  id: string;
  name: string;
  stickers: string[];
}

export const STICKER_PACKS: StickerPack[] = [
  {
    id: "smileys",
    name: "Smileys",
    stickers: ["😀", "😂", "🥹", "😍", "🥰", "😎", "🤩", "😭", "😡", "🥳", "😴", "🤯", "🫠", "🤗", "😇", "🙃"],
  },
  {
    id: "love",
    name: "Love",
    stickers: ["❤️", "🧡", "💛", "💚", "💙", "💜", "💖", "💘", "💝", "💞", "😘", "🫶"],
  },
  {
    id: "animals",
    name: "Animals",
    stickers: ["🐶", "🐱", "🐼", "🐨", "🦊", "🐸", "🐵", "🐧", "🦄", "🐙", "🐢", "🦋"],
  },
  {
    id: "party",
    name: "Party",
    stickers: ["🎉", "🎂", "🎁", "🎈", "🍾", "🥂", "🔥", "✨", "🌟", "🏆", "👏", "🙌"],
  },
  {
    id: "hands",
    name: "Hands",
    stickers: ["👍", "👎", "👋", "🤝", "🙏", "✌️", "🤞", "👌", "💪", "🫡", "🤙", "✋"],
  },
];

const ALL_STICKERS = new Set(STICKER_PACKS.flatMap((pack) => pack.stickers));

export function isAllowedSticker(value: unknown): value is string {
  return typeof value === "string" && ALL_STICKERS.has(value);
}

/* ---------------- GIFs ---------------- */

/** GIFs may only come from Tenor's media CDN. */
const GIF_HOSTS = new Set(["media.tenor.com", "media1.tenor.com", "c.tenor.com"]);

export function isAllowedGifUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 500) {
    return false;
  }

  try {
    const url = new URL(value);
    return url.protocol === "https:" && GIF_HOSTS.has(url.hostname) && !url.username;
  } catch {
    return false;
  }
}

/* ---------------- polls ---------------- */

export const MAX_POLL_OPTIONS = 10;

export const PollInputSchema = z.object({
  question: z.string().trim().min(1, "Question is required").max(300, "Question is too long"),
  options: z
    .array(z.string().trim().min(1, "Options can't be empty").max(100, "Option is too long"))
    .min(2, "Add at least 2 options")
    .max(MAX_POLL_OPTIONS, `At most ${MAX_POLL_OPTIONS} options`)
    .refine(
      (options) => new Set(options.map((option) => option.toLowerCase())).size === options.length,
      "Options must be different",
    ),
  allowMultiple: z.boolean().optional().default(false),
});

export type PollInput = z.infer<typeof PollInputSchema>;

export interface PollOption {
  id: string;
  text: string;
}

export interface ApiPollOption extends PollOption {
  votes: number;
  /** User ids that chose this option. */
  voterIds: string[];
}

export interface ApiPoll {
  id: string;
  question: string;
  options: ApiPollOption[];
  allowMultiple: boolean;
  closed: boolean;
  createdBy: string | null;
  /** Option ids the viewer chose. */
  myVotes: string[];
  /** People who voted (each counted once). */
  totalVoters: number;
}

export function pollPreview(question: string): string {
  return `📊 ${question}`;
}
