// A reseller's profit on ONE product: "+₵30 on every variant of the iPhone 15".
// Optional per-variant overrides live in ResellerPrice (a full price for one variant).
//
// What a reseller charges for a variant (utils/pricing.ts → resellerAskingPrice):
//   override (ResellerPrice) if set, otherwise basePrice + markup, otherwise nothing (sells at base).
// The customer still pays max(that, basePrice), so profit never goes below 0.
import mongoose from "mongoose";

const resellerMarkupSchema = new mongoose.Schema(
  {
    resellerId: { type: mongoose.Schema.Types.ObjectId, ref: "ResellerProfile", required: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
    vendorId: { type: mongoose.Schema.Types.ObjectId, ref: "VendorProfile", required: true }, // copied for fast queries
    markup: { type: Number, required: true, min: 0 }, // pesewas added to the base price
  },
  { timestamps: true }
);

resellerMarkupSchema.index({ resellerId: 1, productId: 1 }, { unique: true });
resellerMarkupSchema.index({ resellerId: 1, vendorId: 1 });

export const ResellerMarkup = mongoose.model("ResellerMarkup", resellerMarkupSchema);
