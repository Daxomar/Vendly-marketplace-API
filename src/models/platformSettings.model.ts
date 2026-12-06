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

    updatedBy: { type: String, default: null }, // Better Auth user id of the admin
  },
  { timestamps: true }
);

export const PlatformSettings = mongoose.model("PlatformSettings", platformSettingsSchema);
