// A place Vendly delivers to, with its price ("Madina · ₵25.00"). Admins add them;
// vendors pick which ones they serve (VendorDelivery). Customers choose one at checkout.
import mongoose from "mongoose";

const deliveryLocationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true }, // what customers see: "Madina"
    covers: { type: String, trim: true, default: "" }, // "Zongo junction to Adenta"
    note: { type: String, trim: true, default: "" }, // for customers: "Call when you arrive"
    price: { type: Number, required: true, min: 0 }, // pesewas, Vendly's price (Vendly's rider delivers)
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

deliveryLocationSchema.index({ name: 1 }, { unique: true, collation: { locale: "en", strength: 2 } });

export const DeliveryLocation = mongoose.model("DeliveryLocation", deliveryLocationSchema);
