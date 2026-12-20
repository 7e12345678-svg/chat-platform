/* ============================================================
 * «មិត្ត AI»: SENTENCES THAT DON'T COME FROM CLAUDE
 *
 * Saved as messages, so they can't follow the app's language
 * setting (only the browser knows it). They follow the letters
 * the person writes in.
 *
 * Help numbers, checked on 2026-12-20:
 *   1280         childhelplinecambodia.org
 *   016…, 095…   tpocambodia.org/contact-us
 *   119          only a directory (therapyroute.com)
 * Change them here and nowhere else: prompt.ts uses HELP too.
 * ============================================================ */

export type Language = "km" | "en";

const KHMER = /[\u1780-\u17ff]/;

/** The language someone writes in; `fallback` for "👍" or "12:30". */
export function languageOf(text: string, fallback: Language = "en"): Language {
  if (KHMER.test(text)) return "km";

  return /[a-z]/i.test(text) ? "en" : fallback;
}

/* ---------------- notices ---------------- */

/** First message of every chat with the AI. */
export const GREETING: Record<Language, string> = {
  km: "សួស្តី! ខ្ញុំជា មិត្ត AI 👋 ខ្ញុំជា AI មិនមែនមនុស្សទេ ប៉ុន្តែអ្នកអាចសរសេរមកខ្ញុំពេលណាក៏បាន។ ថ្ងៃនេះអ្នកយ៉ាងម៉េចដែរ?",
  en: "Hi! I'm មិត្ត AI 👋 I'm an AI, not a person, but you can write to me any time. How is your day going?",
};

/** Claude can't be reached, or the credit is used up. */
export const UNAVAILABLE: Record<Language, string> = {
  km: "សុំទោស ឥឡូវនេះខ្ញុំឆ្លើយមិនបានទេ។ សូមសាកម្តងទៀតនៅពេលក្រោយ។",
  en: "Sorry, I can't answer right now. Please try again later.",
};

/** Claude won't talk about this. */
export const DECLINED: Record<Language, string> = {
  km: "សុំទោស រឿងនេះខ្ញុំជួយមិនបានទេ។ យើងនិយាយរឿងផ្សេងវិញបានទេ?",
  en: "Sorry, I can't help with that. Can we talk about something else?",
};

const NOTICES = new Set([GREETING, UNAVAILABLE, DECLINED].flatMap((text) => Object.values(text)));

/** One of the sentences above: not something Claude said. */
export function isNotice(text: string): boolean {
  return NOTICES.has(text);
}

/* ---------------- help ---------------- */

export const HELP: Record<Language, string> = {
  km: `បើអ្នកកំពុងគិតចង់ធ្វើបាបខ្លួនឯង សូមនិយាយជាមួយមនុស្សពិតឥឡូវនេះ៖
• 1280៖ Child Helpline Cambodia ឥតគិតថ្លៃ 24 ម៉ោង (អាយុដល់ 25 ឆ្នាំ)
• 016 222 597 ឬ 095 777 004៖ មជ្ឈមណ្ឌល TPO រាល់ថ្ងៃ ម៉ោង 8 ដល់ 12 និង 1 ដល់ 4 រសៀល
• 119៖ រថយន្តសង្គ្រោះ ពេលមានគ្រោះថ្នាក់ភ្លាមៗ`,
  en: `If you are thinking about hurting yourself, please talk with a person now:
• 1280: Child Helpline Cambodia, free, 24 hours (up to age 25)
• 016 222 597 or 095 777 004: TPO Cambodia, every day 8 to 12 and 1 to 4
• 119: ambulance, when there is immediate danger`,
};

/** Khmer has no spaces between words, so these are matched without any. */
const KHMER_DANGER = [
  /ស(?:ម្លា|ំលា)ប់ខ្លួន/,
  /អត្តឃាត/,
  /(?<!កុំ)ធ្វើបាបខ្លួនឯង/,
  // "don't want to live (any more)", but not "… live in Phnom Penh".
  /(?:មិន|លែង|ឈប់|អត់)ចង់រស់(?!នៅ(?!ទៀត|លើ))/,
  // "I want to die". After another word it means "almost": សើចចង់ស្លាប់.
  /(?:^|[^\p{L}\p{M}]|ខ្ញុំ|អញ)(?:ពិតជា|គ្រាន់តែ|តែងតែ|ឥឡូវនេះ|ឥឡូវ|ពេលនេះ|ក៏)?ចង់(?:ស្លាប់|ងាប់)/u,
];

const ENGLISH_DANGER = [
  /\b(?:kill|killing|hurt|hurting|harm|harming|cut|cutting) my ?self\b/,
  /\bself[- ]harm/,
  /\bsuicid(?:e|al)\b/,
  /\b(?:want to|wanna|wish to) (?:die|be dead)\b/,
  /\bend(?:ing)? (?:my (?:own )?life|it all)\b/,
  /\b(?:don'?t|do not|no longer) (?:want to|wanna) (?:live|be alive|exist)\b(?! (?:in|at|with|here|there|near|on|alone)\b)/,
];

/**
 * Is this about suicide or self-harm? Then the help numbers must
 * be in the answer. A safety net for the clear cases: Claude is
 * asked to notice the others.
 */
export function needsHelp(text: string): boolean {
  const khmer = text.normalize("NFC").replace(/[\s\u200b-\u200d\u2060\ufeff]/g, "");
  const english = text.toLowerCase().replace(/[’ʼ`]/g, "'").replace(/\s+/g, " ");

  return KHMER_DANGER.some((pattern) => pattern.test(khmer)) || ENGLISH_DANGER.some((pattern) => pattern.test(english));
}
