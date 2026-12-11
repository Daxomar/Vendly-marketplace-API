// A reseller asking to withdraw her available profit. One open request at a time.
// The admin checks it and sends it (by hand for now), then marks it sent.
import mongoose from "mongoose";

const payoutSchema = new mongoose.Schema(
  {
    resellerId: { type: mongoose.Schema.Types.ObjectId, ref: "ResellerProfile", required: true },
    amount: { type: Number, required: true, min: 1 }, // pesewas she asked for
    fee: { type: Number, required: true, min: 0 }, // withdrawal fee (a % setting)
    net: { type: Number, required: true }, // what she receives
    transferFee: { type: Number, default: 0, min: 0 }, // what SENDING it cost Vendly (MoMo/bank charge), logged when sent
    payoutTo: { method: String, network: String, accountName: String, accountNumber: String }, // snapshot
    status: { type: String, enum: ["requested", "sent", "rejected"], default: "requested" },
    reference: { type: String, default: "" },
    reason: { type: String, default: "" }, // why it was rejected
    decidedAt: { type: Date, default: null },
    decidedBy: { type: String, default: null },
  },
  { timestamps: true }
);

payoutSchema.index({ resellerId: 1, status: 1 });
payoutSchema.index({ status: 1, createdAt: -1 });
// One open request per reseller, enforced by the database (two taps at once can't both get in)
payoutSchema.index({ resellerId: 1 }, { unique: true, partialFilterExpression: { status: "requested" } });

export const Payout = mongoose.model("Payout", payoutSchema);
