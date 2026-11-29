import { Request, Response } from "express";
import * as directoryService from "./directory.service.js";
import { ok } from "../../utils/respond.js";

// GET /api/v1/vendors?search=&category=
export async function listDirectory(req: Request, res: Response) {
  ok(res, await directoryService.listDirectory(req.validated.query));
}

// GET /api/v1/vendors/:slug
export async function getDirectoryVendor(req: Request, res: Response) {
  ok(res, await directoryService.getDirectoryVendor(req.validated.params.slug));
}
