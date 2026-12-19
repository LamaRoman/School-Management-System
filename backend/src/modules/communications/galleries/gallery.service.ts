import { NotFoundError } from "../../../errors/NotFoundError";
import { uploadGalleryPhoto, deleteGalleryPhoto } from "../../upload/upload.service";
import * as gallery from "./gallery.repository";
import type { UpdateGallery, UploadGallery } from "./gallery.validation";
import { revalidateWebsite } from "../website/websiteRevalidate.service";

export function list(schoolId: string) {
  return gallery.list(schoolId);
}

export function listPublic(identifier: string) {
  return gallery.listPublic(identifier);
}

export async function upload(
  schoolId: string, actorId: string, files: { buffer: Buffer; mimetype: string }[], info: UploadGallery,
) {
  const uploaded = [];
  for (const file of files) {
    const { id } = await gallery.reserve(schoolId, actorId, info);
    const result = await uploadGalleryPhoto(file.buffer, file.mimetype, schoolId, id);
    uploaded.push(await gallery.saveUpload(schoolId, id, result.url, result.storageType));
  }

  revalidateWebsite(schoolId, "gallery");
  return uploaded;
}

export async function update(schoolId: string, id: string, data: UpdateGallery) {
  if (!await gallery.find(schoolId, id)) throw new NotFoundError("Photo not found");

  const updated = await gallery.update(schoolId, id, data);
  revalidateWebsite(schoolId, "gallery");
  return updated;
}

export async function remove(schoolId: string, id: string) {
  const existing = await gallery.find(schoolId, id);
  if (!existing) throw new NotFoundError("Photo not found");

  await deleteGalleryPhoto(existing.url);
  await gallery.remove(schoolId, id);
  revalidateWebsite(schoolId, "gallery");
}
