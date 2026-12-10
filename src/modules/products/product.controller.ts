// Products: thin handlers. Vendor routes pass req.vendor (from the session), never an id from the body.
import { Request, Response } from "express";
import { ok, created } from "../../utils/respond.js";
import * as importService from "./import.service.js";
import * as productService from "./product.service.js";

// ── Vendor (/api/v1/vendor/products) ──
export async function listMyProducts(req: Request, res: Response) {
  const { items, meta } = await productService.listVendorProducts(req.vendor._id, req.validated.query);
  ok(res, items, meta);
}
export async function getMyProduct(req: Request, res: Response) {
  ok(res, await productService.getVendorProduct(req.vendor._id, req.validated.params.productId));
}
export async function createProduct(req: Request, res: Response) {
  created(res, await productService.createProduct(req.vendor, req.body));
}
export async function updateProduct(req: Request, res: Response) {
  ok(res, await productService.updateProduct(req.vendor._id, req.validated.params.productId, req.body));
}
export async function archiveProduct(req: Request, res: Response) {
  ok(res, await productService.archiveProduct(req.vendor._id, req.validated.params.productId));
}
export async function addVariant(req: Request, res: Response) {
  created(res, await productService.addVariant(req.vendor, req.validated.params.productId, req.body));
}
export async function updateVariant(req: Request, res: Response) {
  const { productId, variantId } = req.validated.params;
  ok(res, await productService.updateVariant(req.vendor._id, productId, variantId, req.body));
}

// ── Admin (/api/v1/admin/products, /admin/variants) ──
export async function listAllProducts(req: Request, res: Response) {
  const { items, meta } = await productService.listAllProducts(req.validated.query);
  ok(res, items, meta);
}
export async function getProduct(req: Request, res: Response) {
  ok(res, await productService.getProductForAdmin(req.validated.params.productId));
}
export async function setProductStatus(req: Request, res: Response) {
  ok(res, await productService.setProductStatus(req.validated.params.productId, req.body));
}
export async function setBasePrice(req: Request, res: Response) {
  ok(res, await productService.setBasePrice(req.validated.params.variantId, req.body.basePrice));
}

// CSV import: check (nothing saved), then run
export async function checkImport(req: Request, res: Response) {
  ok(res, await importService.checkImport(req.vendor, req.body));
}
export async function runImport(req: Request, res: Response) {
  ok(res, await importService.runImport(req.vendor, req.body));
}
