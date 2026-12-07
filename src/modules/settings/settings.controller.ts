// Admin: read and change the marketplace rules
import { Request, Response } from "express";
import { ok } from "../../utils/respond.js";
import * as settingsService from "./settings.service.js";

export async function getSettings(_req: Request, res: Response) {
  ok(res, await settingsService.getSettings());
}

export async function updateSettings(req: Request, res: Response) {
  ok(res, await settingsService.updateSettings(req.body, req.user.id));
}
