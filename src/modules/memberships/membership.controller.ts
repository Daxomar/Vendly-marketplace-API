import { Request, Response } from "express";
import * as membershipService from "./membership.service.js";
import { ok, created } from "../../utils/respond.js";

// POST /api/v1/reseller/memberships
// 201 for a new store, 200 if they had already joined (nothing changed)
export async function joinVendor(req: Request, res: Response) {
  const result = await membershipService.joinVendor(req.reseller, req.body);
  if (result.alreadyMember) return ok(res, result.store);
  created(res, result.store);
}

// GET /api/v1/reseller/stores
export async function listMyStores(req: Request, res: Response) {
  ok(res, await membershipService.listMyStores(req.reseller));
}

// GET /api/v1/reseller/vendors
export async function listVendorsForReseller(req: Request, res: Response) {
  const { items, meta } = await membershipService.listVendorsForReseller(req.reseller, req.validated.query);
  ok(res, items, meta);
}

// PATCH /api/v1/reseller/stores/:membershipId
export async function updateStore(req: Request, res: Response) {
  ok(res, await membershipService.updateStore(req.reseller, req.validated.params.membershipId, req.body));
}

// DELETE /api/v1/reseller/stores/:membershipId  (leave the vendor)
export async function leaveVendor(req: Request, res: Response) {
  ok(res, await membershipService.leaveVendor(req.reseller, req.validated.params.membershipId));
}

// GET /api/v1/vendor/resellers
export async function listVendorResellers(req: Request, res: Response) {
  ok(res, await membershipService.listVendorResellers(req.vendor._id));
}

// GET /api/v1/vendor/resellers/:resellerId
export async function getVendorReseller(req: Request, res: Response) {
  ok(res, await membershipService.getVendorReseller(req.vendor._id, req.validated.params.resellerId));
}
