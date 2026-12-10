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
    // Stage 4 money rules (amounts in pesewas)
    provider: z.enum(["paystack", "moolre"]).optional(),
    serviceFee: z
      .object({
        mode: z.enum(["pass", "absorb", "flat", "threshold"]).optional(),
        flat: z.number().int().min(0).max(100000).optional(),
        threshold: z.number().int().min(0).optional(),
      })
      .strict()
      .optional(),
    moolreAddsOwnFee: z.boolean().optional(),
    payouts: z
      .object({ mode: z.enum(["manual", "moolre", "paystack"]).optional(), confirmByPhone: z.boolean().optional(), paused: z.boolean().optional() })
      .strict()
      .optional(),
    holdHours: z.number().int().min(0).max(720).optional(),
    withdrawalFeePercent: z.number().min(0).max(20).optional(),
    minWithdrawal: z.number().int().min(0).optional(),
    marginGuardPercent: z.number().min(0).max(50).optional(),
  })
  .strict();
