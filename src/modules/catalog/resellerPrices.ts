// Works out what ONE reseller charges for a list of variants, from their product
// markups and per-variant overrides. Used by the public store and the reseller's
// own catalogue, so both always show the same price.
import { ResellerMarkup, ResellerPrice } from "../../models/index.js";
import { resellerAskingPrice } from "../../utils/pricing.js";

type VariantLike = { _id: any; productId: any; basePrice: number };

export async function resellerPriceLookup(resellerId: any, variants: VariantLike[]) {
  const productIds = [...new Set(variants.map((v) => v.productId.toString()))];
  const [markups, overrides] = await Promise.all([
    ResellerMarkup.find({ resellerId, productId: { $in: productIds } }).lean(),
    ResellerPrice.find({ resellerId, variantId: { $in: variants.map((v) => v._id) } }).lean(),
  ]);
  const markupByProduct = new Map(markups.map((m) => [m.productId.toString(), m.markup]));
  const overrideByVariant = new Map(overrides.map((o) => [o.variantId.toString(), o.price]));

  return {
    markupFor: (productId: any) => markupByProduct.get(productId.toString()) ?? null,
    overrideFor: (variantId: any) => overrideByVariant.get(variantId.toString()) ?? null,
    // What the reseller asks for this variant (null = sells at base price)
    askingPrice: (v: VariantLike) =>
      resellerAskingPrice(v.basePrice, markupByProduct.get(v.productId.toString()), overrideByVariant.get(v._id.toString())),
  };
}
