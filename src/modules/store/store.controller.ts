import { Request, Response } from "express";
import * as storeService from "./store.service.js";
import { ok } from "../../utils/respond.js";

// GET /api/v1/store/:resellerCode  (all of a reseller's stores)
export async function getResellerHub(req: Request, res: Response) {
  ok(res, await storeService.getResellerHub(req.validated.params.resellerCode));
}

// GET /api/v1/store/:resellerCode/:storeSlug
export async function getStoreInfo(req: Request, res: Response) {
  ok(res, await storeService.getStoreInfo(req.store));
}

// GET /api/v1/store/:resellerCode/:storeSlug/products
export async function listStoreProducts(req: Request, res: Response) {
  const { items, meta } = await storeService.listStoreProducts(req.store, req.validated.query);
  ok(res, items, meta);
}

// GET /api/v1/store/:resellerCode/:storeSlug/products/:productSlug
export async function getStoreProduct(req: Request, res: Response) {
  ok(res, await storeService.getStoreProduct(req.store, req.validated.params.productSlug));
}
