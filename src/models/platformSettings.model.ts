// Marketplace rules the admin can change from the dashboard without a deploy.
// There is exactly ONE document (key "platform"); settings.service.ts creates it
// with the defaults below the first time it's read.
// Add a new rule here, in settings.validation.ts and in the admin Settings page.
import mongoose from "mongoose";

const platformSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: "platform", unique: true },

    // A reseller who leaves a vendor must wait before joining it again,
    // so nobody hops in and out (e.g. to get around a vendor limit later).
    rejoinWait: {
      enabled: { type: Boolean, default: false },
      days: { type: Number, default: 7, min: 1, max: 90 },
    },

    // ── Stage 4: money rules (ROADMAP.md → Stage 4). Changes apply to new orders only. ──
    provider: { type: String, enum: ["paystack", "moolre"], default: "paystack" },
    // pass = customer pays the provider's exact fee · absorb = Vendly pays it ·
    // flat = a fixed fee · threshold = pass, but only on totals above `threshold`
    serviceFee: {
      mode: { type: String, enum: ["pass", "absorb", "flat", "threshold"], default: "pass" },
      flat: { type: Number, default: 0, min: 0 }, // pesewas
      threshold: { type: Number, default: 0, min: 0 }, // pesewas
    },
    moolreAddsOwnFee: { type: Boolean, default: false }, // Moolre's page adds its fee itself → we add nothing
    payouts: {
      mode: { type: String, enum: ["manual", "moolre", "paystack"], default: "manual" },
      confirmByPhone: { type: Boolean, default: true },
      paused: { type: Boolean, default: false },
    },
    holdHours: { type: Number, default: 24, min: 0, max: 720 }, // after delivery, then final
    withdrawalFeePercent: { type: Number, default: 1.5, min: 0, max: 20 },
    minWithdrawal: { type: Number, default: 2000, min: 0 }, // pesewas
    marginGuardPercent: { type: Number, default: 3, min: 0, max: 50 },

    updatedBy: { type: String, default: null }, // Better Auth user id of the admin
  },
  { timestamps: true }
);

export const PlatformSettings = mongoose.model("PlatformSettings", platformSettingsSchema);
