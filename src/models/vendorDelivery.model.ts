// One vendor × one delivery location: does the vendor serve it, and who delivers.
// By default Vendly's rider delivers at Vendly's price and Vendly keeps the fee. A vendor can
// ask for its own price there; once an admin approves, the vendor delivers and gets the fee.
import mongoose from "mongoose";

const vendorDeliverySchema = new mongoose.Schema(
  {
    vendorId: { type: mongoose.Schema.Types.ObjectId, ref: "VendorProfile", required: true },
    locationId: { type: mongoose.Schema.Types.ObjectId, ref: "DeliveryLocation", required: true },
    isOn: { type: Boolean, default: true }, // off = "we no longer deliver here" (hidden at checkout)

    ownPrice: { type: Number, min: 0, default: null }, // pesewas the vendor asked for
    ownPriceStatus: { type: String, enum: ["none", "pending", "approved", "rejected"], default: "none" },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

vendorDeliverySchema.index({ vendorId: 1, locationId: 1 }, { unique: true });
vendorDeliverySchema.index({ ownPriceStatus: 1 });

export const VendorDelivery = mongoose.model("VendorDelivery", vendorDeliverySchema);
