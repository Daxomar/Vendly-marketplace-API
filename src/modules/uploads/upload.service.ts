// Image uploads go STRAIGHT from the browser to Cloudinary, so big files never pass through
// our API. The API only signs the upload: it proves the request came from a logged-in vendor
// or admin, and fixes the folder. The browser then sends the file with these fields to
// https://api.cloudinary.com/v1_1/{cloudName}/image/upload and gets back { secure_url, public_id },
// which go into the product's images: [{ url: secure_url, publicId: public_id }].
import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/AppError.js";

export function signImageUpload(folder: string) {
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    throw new AppError(503, "UPLOADS_NOT_CONFIGURED", "Image uploads aren't set up on this server (Cloudinary keys missing)");
  }
  const timestamp = Math.floor(Date.now() / 1000);
  // Cloudinary's rule: sort the signed params, join as key=value&..., append the secret, SHA-1 it
  const toSign = `folder=${folder}&timestamp=${timestamp}`;
  const signature = crypto.createHash("sha1").update(toSign + env.CLOUDINARY_API_SECRET).digest("hex");
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`,
    videoUploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/video/upload`, // same fields work for Status clips
    fields: { api_key: env.CLOUDINARY_API_KEY, timestamp, folder, signature },
  };
}
