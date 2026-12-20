import { z } from "zod";

import { MAX_POLL_OPTIONS, type PollInput } from "./rich";

/* Server only: rich.ts is loaded by the browser, zod must not be. */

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
}) satisfies z.ZodType<PollInput>;
