import { Request, Response } from "express";
import * as adminService from "./admin.service.js";
import * as resellerService from "../resellers/reseller.service.js";
import { ok, created } from "../../utils/respond.js";

// POST /api/v1/admin/admins
export async function createAdmin(req: Request, res: Response) {
  created(res, await adminService.createAdmin(req.body));
}

// GET /api/v1/admin/admins
export async function listAdmins(_req: Request, res: Response) {
  ok(res, await adminService.listAdmins());
}

// GET /api/v1/admin/resellers
export async function listResellers(req: Request, res: Response) {
  const { items, meta } = await resellerService.listResellers(req.validated.query);
  ok(res, items, meta);
}

// GET /api/v1/admin/resellers/:resellerId
export async function getReseller(req: Request, res: Response) {
  ok(res, await resellerService.getResellerForAdmin(req.validated.params.resellerId));
}

// PATCH /api/v1/admin/resellers/:resellerId/status
export async function setResellerStatus(req: Request, res: Response) {
  ok(res, await resellerService.setResellerStatus(req.validated.params.resellerId, req.body.status));
}
