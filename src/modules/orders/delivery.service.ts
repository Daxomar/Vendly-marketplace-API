// DELIVERY LOCATIONS (admin): where Vendly delivers and for how much. Customers pick one at
// checkout; the price is copied onto the order, so changing it never touches past orders.
// Vendor switches and own prices (VendorDelivery) come next; until then every vendor uses all.
import { DeliveryLocation } from "../../models/index.js";
import { conflict, notFound } from "../../utils/AppError.js";

export const listLocations = () => DeliveryLocation.find().sort({ name: 1 }).lean();

export async function createLocation(input: any) {
  try {
    return await DeliveryLocation.create(input);
  } catch (err: any) {
    if (err?.code === 11000) throw conflict("LOCATION_EXISTS", "A location with that name already exists");
    throw err;
  }
}

export async function updateLocation(id: string, input: any) {
  try {
    const location = await DeliveryLocation.findByIdAndUpdate(id, { $set: input }, { returnDocument: "after", runValidators: true });
    if (!location) throw notFound("LOCATION_NOT_FOUND", "Delivery location not found");
    return location;
  } catch (err: any) {
    if (err?.code === 11000) throw conflict("LOCATION_EXISTS", "A location with that name already exists");
    throw err;
  }
}
