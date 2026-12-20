import { z } from "zod";

import { DEVICES, MAX_SAMPLES, METRICS, routeOf } from "@/lib/performance";

/** POST /api/performance. Server only: zod stays out of the browser. */
export const PerformanceReportSchema = z.object({
  device: z.enum(DEVICES),
  samples: z
    .array(
      z.object({
        metric: z.enum(METRICS),
        // Nothing but known words and ":id": no ids, names or searches.
        target: z.string().max(120).refine((value) => routeOf(value) === value, "Invalid address"),
        value: z.number().min(0).max(10 * 60 * 1000),
      }),
    )
    .min(1)
    .max(MAX_SAMPLES),
});
