// What the admin may change in the marketplace rules. Every field is optional,
// so the dashboard can save one switch at a time.
import { z } from "zod";

export const updateSettingsSchema = z
  .object({
    rejoinWait: z
      .object({
        enabled: z.boolean().optional(),
        days: z.number().int().min(1).max(90).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
