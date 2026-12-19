import { z } from "zod";

const MAX_CAPTION = 500;
const MAX_DESCRIPTION = 2000;

function multipartText(maxLength: number) {
  return z.preprocess(value => typeof value === "string" ? value.slice(0, maxLength) : undefined, z.string().optional());
}

export const uploadGallerySchema = z.object({
  caption: multipartText(MAX_CAPTION),
  description: multipartText(MAX_DESCRIPTION),
});

export const updateGallerySchema = z.object({
  caption: z.string().max(MAX_CAPTION).optional(),
  description: z.string().max(MAX_DESCRIPTION).optional(),
  displayOrder: z.number().int().optional(),
});

export type UploadGallery = z.infer<typeof uploadGallerySchema>;
export type UpdateGallery = z.infer<typeof updateGallerySchema>;
