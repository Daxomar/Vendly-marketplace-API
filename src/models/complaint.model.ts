// A complaint about a paid order, from the customer (her order page) or the reseller.
// Only admins see and settle them. One open complaint per order at a time.
import mongoose from "mongoose";

export const COMPLAINT_REASONS = ["not_delivered", "damaged", "wrong_item", "not_as_described", "other"] as const;

const complaintSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    code: { type: String, required: true }, // the order code, for searching
    from: { type: String, enum: ["customer", "reseller"], required: true },
    reason: { type: String, enum: COMPLAINT_REASONS, required: true },
    message: { type: String, trim: true, required: true },
    status: { type: String, enum: ["open", "resolved", "rejected"], default: "open", index: true },
    resolution: { type: String, trim: true, default: "" }, // what the admin decided, shown to the customer
    decidedAt: { type: Date, default: null },
    decidedBy: { type: String, default: null }, // admin user id
  },
  { timestamps: true }
);

export const Complaint = mongoose.model("Complaint", complaintSchema);
