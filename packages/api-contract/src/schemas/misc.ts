import { fileTypeFromBuffer } from "file-type";
import { z } from "zod/v4";

import { toSlug, validSlugRegex } from "@agentset/utils";

const allowedImageTypes = [
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
];

export const base64ImageSchema = z
  .string()
  .trim()
  .regex(/^data:image\/(png|jpeg|jpg|gif|webp);base64,/, {
    message: "Invalid image format, supports only png, jpeg, jpg, gif, webp.",
  })
  .refine(
    async (str) => {
      const base64Data = str.split(",")[1];

      if (!base64Data) {
        return false;
      }

      try {
        const buffer = new Uint8Array(Buffer.from(base64Data, "base64"));
        const fileType = await fileTypeFromBuffer(buffer);

        return fileType && allowedImageTypes.includes(fileType.mime);
      } catch {
        return false;
      }
    },
    {
      message: "Invalid image format, supports only png, jpeg, jpg, gif, webp.",
    },
  )
  .transform((v) => v || null);

// Read on use, not at import, so the contract loads without the storage env.
// Same value as the validated env.ASSETS_S3_URL, which treats "" as unset.
const assetsUrl = () => `${process.env.ASSETS_S3_URL || undefined}`;

// Base64 encoded image or S3_URL
// This schema contains an async refinement check for base64 image validation,
// which requires using parseAsync() instead of parse() when validating
export const uploadedImageSchema = z
  .union([
    base64ImageSchema,
    z
      .url()
      .trim()
      .refine((url) => url.startsWith(assetsUrl()), {
        error: () => `URL must start with ${assetsUrl()}`,
      }),
  ])
  .transform((v) => v || null);

export const slugSchema = z
  .string()
  .min(2, "Slug must be at least 2 characters")
  .max(48, "Slug must be less than 48 characters")
  .transform((v) => toSlug(v))
  .refine((v) => validSlugRegex.test(v), { message: "Invalid slug format" });
