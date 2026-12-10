// Cloudinary stores product images and logos. Fill in the three
// CLOUDINARY_* values in .env and uploads work. Without them, the API still
// runs; only uploads are refused.
import { v2 as cloudinary } from "cloudinary";
import { env, features } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { logger } from "./logger.js";

if (features.cloudinary) {
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

// Upload an image held in memory (e.g. from a multipart form) to a folder
// such as "vendly/products". Returns what we store on the document.
export async function uploadImage(buffer: Buffer, folder: string): Promise<{ url: string; publicId: string }> {
  if (!features.cloudinary) {
    throw new AppError(503, "UPLOADS_NOT_CONFIGURED", "Image uploads are not configured on this server");
  }
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ folder, resource_type: "image" }, (error, result) => {
      if (error || !result) return reject(error || new Error("Upload failed"));
      resolve({ url: result.secure_url, publicId: result.public_id });
    });
    stream.end(buffer);
  });
}

export async function deleteImage(publicId: string, resourceType: "image" | "video" = "image") {
  if (!features.cloudinary || !publicId) return;
  await cloudinary.uploader.destroy(publicId, { invalidate: true, resource_type: resourceType });
}

// Files that are no longer used anywhere (a photo removed from a product, an archived product's
// extra photos, a product replaced by an import). Never blocks the request: a failed delete is
// logged and leaves an orphan file in Cloudinary, not a broken product.
export function deleteFiles(files: { publicId?: string }[] = [], resourceType: "image" | "video" = "image") {
  for (const f of files) {
    if (!f?.publicId) continue;
    deleteImage(f.publicId, resourceType).catch((err) => logger.error(`Cloudinary delete failed for ${f.publicId}: ${err?.message}`));
  }
}

// What was in `before` but isn't in `after` (compared by publicId)
export const removedFiles = (before: any[] = [], after: any[] = []) => {
  const kept = new Set(after.map((f) => f?.publicId).filter(Boolean));
  return before.filter((f) => f?.publicId && !kept.has(f.publicId));
};
