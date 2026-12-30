import { NotFoundError } from "../../../errors/NotFoundError";
import { uploadGalleryPhoto, deleteGalleryPhoto, prepareGalleryImage, websiteMediaStoredSize, discardReservedWebsiteImage, signedOwnedMedia, publicMediaUrl, isOwnedMediaReference } from "../../upload/upload.service";
import logger from "../../../utils/logger";
import * as gallery from "./gallery.repository";
import type { UpdateGallery, UploadGallery } from "./gallery.validation";
import { revalidateWebsite } from "../website/websiteRevalidate.service";
import { getWebsiteMediaImageMaxMb } from "../websiteMediaQuota";

async function display<T extends { url: string }>(row: T, schoolId: string): Promise<T> {
  return { ...row, url: await signedOwnedMedia(row.url, schoolId, "gallery") || "" };
}
export async function list(schoolId: string) {
  return Promise.all((await gallery.list(schoolId)).map(row => display(row, schoolId)));
}
export async function listPublic(identifier: string) {
  const rows = await gallery.listPublic(identifier);
  return rows.flatMap(({ schoolId, ...row }) => {
    const url = publicMediaUrl(row.url, schoolId, "gallery", schoolId, row.id);
    return url ? [{ ...row, url }] : [];
  });
}
export async function publicImage(identifier: string, id: string) {
  const row = await gallery.findPublicImage(identifier, id);
  if (!row || !isOwnedMediaReference(row.url, row.schoolId, "gallery")) throw new NotFoundError("Photo not found");
  const url = await signedOwnedMedia(row.url, row.schoolId, "gallery", 120);
  if (!url) throw new NotFoundError("Photo not found");
  return url;
}

export async function upload(
  schoolId: string, actorId: string, files: { buffer: Buffer }[], info: UploadGallery,
) {
  const imageMaxMb = await getWebsiteMediaImageMaxMb(schoolId);
  const images = [];
  for (const file of files) {
    images.push(await prepareGalleryImage(file.buffer, imageMaxMb));
  }

  const reservations = await gallery.reserveBatch(schoolId, actorId, info, images.map(websiteMediaStoredSize), images.map(image => image.buffer.length));
  const uploaded: { id: string; url: string; storageType: string }[] = [];
  let attempted = 0;
  try {
    for (const [index, image] of images.entries()) {
      const { id } = reservations[index];
      attempted = index + 1;
      const result = await uploadGalleryPhoto(image, schoolId, id);
      uploaded.push({ id, ...result });
    }
    const records = await gallery.saveUploads(schoolId, uploaded);
    revalidateWebsite(schoolId, "gallery");
    return Promise.all(records.map(row => display(row, schoolId)));
  } catch (error) {
    // A failed commit acknowledgement is ambiguous: do not delete any
    // already-published object. When cleanup itself fails, leave its bytes
    // reserved so a failed upload cannot bypass the storage allowance.
    for (const [index, { id }] of reservations.entries()) {
      try {
        const row = await gallery.findReservation(schoolId, id);
        if (row?.url) continue;
        if (index < attempted) {
          await discardReservedWebsiteImage(schoolId, id, "gallery", images[index].mimetype);
        }
        await gallery.discardUnpublished(schoolId, id);
      } catch (cleanupError) {
        logger.warn({ err: cleanupError, schoolId, id }, "Could not clean up unpublished gallery media; quota remains reserved");
      }
    }
    throw error;
  }
}

export async function update(schoolId: string, id: string, data: UpdateGallery) {
  if (!await gallery.find(schoolId, id)) throw new NotFoundError("Photo not found");

  const updated = await gallery.update(schoolId, id, data);
  revalidateWebsite(schoolId, "gallery");
  return display(updated, schoolId);
}

export async function remove(schoolId: string, id: string) {
  const existing = await gallery.find(schoolId, id);
  if (!existing) throw new NotFoundError("Photo not found");

  await deleteGalleryPhoto(existing.url, schoolId);
  await gallery.remove(schoolId, id);
  revalidateWebsite(schoolId, "gallery");
}
