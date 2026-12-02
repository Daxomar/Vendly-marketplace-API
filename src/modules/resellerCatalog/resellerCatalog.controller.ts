// The reseller's catalogue: products in one of their stores, their prices and the share kit.
import { Request, Response } from "express";
import { ok } from "../../utils/respond.js";
import * as catalogueService from "./resellerCatalog.service.js";

// GET /reseller/stores/:membershipId/products
export async function listCatalogue(req: Request, res: Response) {
  const { items, meta } = await catalogueService.listCatalogue(req.reseller, req.validated.params.membershipId, req.validated.query);
  ok(res, items, meta);
}

// GET /reseller/stores/:membershipId/products/:productSlug
export async function getProduct(req: Request, res: Response) {
  const { membershipId, productSlug } = req.validated.params;
  ok(res, await catalogueService.getCatalogueProduct(req.reseller, membershipId, productSlug));
}

// PUT /reseller/stores/:membershipId/products/:productSlug/price
export async function setPrice(req: Request, res: Response) {
  const { membershipId, productSlug } = req.validated.params;
  ok(res, await catalogueService.setProductPrice(req.reseller, membershipId, productSlug, req.body));
}

// GET /reseller/stores/:membershipId/products/:productSlug/share-kit
export async function getShareKit(req: Request, res: Response) {
  const { membershipId, productSlug } = req.validated.params;
  ok(res, await catalogueService.getShareKit(req.reseller, membershipId, productSlug, req.validated.query.variantId));
}
