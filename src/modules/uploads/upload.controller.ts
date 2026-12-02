// POST /vendor/uploads/image-signature: signed fields for one browser → Cloudinary upload
import { Request, Response } from "express";
import { ok } from "../../utils/respond.js";
import { signImageUpload } from "./upload.service.js";

export async function signVendorImageUpload(req: Request, res: Response) {
  ok(res, signImageUpload(`vendly/products/${req.vendor._id}`));
}
