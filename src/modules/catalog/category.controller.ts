import { Request, Response } from "express";
import * as categoryService from "./category.service.js";
import { ok, created } from "../../utils/respond.js";

// GET /api/v1/categories
export async function listCategories(_req: Request, res: Response) {
  ok(res, await categoryService.listCategories());
}

// GET /api/v1/admin/categories
export async function listAllCategories(_req: Request, res: Response) {
  ok(res, await categoryService.listAllCategories());
}

// POST /api/v1/admin/categories
export async function createCategory(req: Request, res: Response) {
  created(res, await categoryService.createCategory(req.body));
}

// PATCH /api/v1/admin/categories/:categoryId
export async function updateCategory(req: Request, res: Response) {
  ok(res, await categoryService.updateCategory(req.validated.params.categoryId, req.body));
}
