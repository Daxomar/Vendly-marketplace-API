// Explore products: a vendor's shop as a reseller sees it (base prices; her profit once joined)
import { Request, Response } from "express";
import { ok } from "../../utils/respond.js";
import * as exploreService from "./explore.service.js";

export async function getVendor(req: Request, res: Response) {
  ok(res, await exploreService.getVendor(req.reseller, req.validated.params.slug));
}

export async function listProducts(req: Request, res: Response) {
  const { items, meta } = await exploreService.listProducts(req.reseller, req.validated.params.slug, req.validated.query);
  ok(res, items, meta);
}

export async function getProduct(req: Request, res: Response) {
  ok(res, await exploreService.getProduct(req.reseller, req.validated.params.slug, req.validated.params.productSlug));
}
