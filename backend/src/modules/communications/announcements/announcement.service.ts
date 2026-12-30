import { NotFoundError } from "../../../errors/NotFoundError";
import logger from "../../../utils/logger";
import { deleteAnnouncementImage, prepareGalleryImage, uploadAnnouncementImage, websiteMediaStoredSize, discardReservedWebsiteImage, signedOwnedMedia, publicMediaUrl, isOwnedMediaReference, type UploadResult } from "../../upload/upload.service";
import * as announcements from "./announcement.repository";
import { revalidateWebsite } from "../website/websiteRevalidate.service";
import { getWebsiteMediaImageMaxMb } from "../websiteMediaQuota";

async function display<T extends { imageUrl: string }>(row: T, schoolId: string): Promise<T> {
  return { ...row, imageUrl: await signedOwnedMedia(row.imageUrl, schoolId, "announcements") || "" };
}
export async function list(schoolId: string) {
  return Promise.all((await announcements.list(schoolId)).map(row => display(row, schoolId)));
}
export async function getPublic(identifier: string) {
  const result = await announcements.findPublic(identifier);
  if (!result) return null;
  const { schoolId, ...row } = result;
  const imageUrl = publicMediaUrl(row.imageUrl, schoolId, "announcements", schoolId, row.id);
  return imageUrl ? { ...row, imageUrl } : null;
}
export async function publicImage(identifier: string, id: string) {
  const row = await announcements.findPublicImage(identifier, id);
  if (!row || !isOwnedMediaReference(row.imageUrl, row.schoolId, "announcements")) throw new NotFoundError("Announcement not found");
  const url = await signedOwnedMedia(row.imageUrl, row.schoolId, "announcements", 120);
  if (!url) throw new NotFoundError("Announcement not found");
  return url;
}
export async function create(schoolId: string, actorId: string, image: { buffer: Buffer }) {
  const imageMaxMb = await getWebsiteMediaImageMaxMb(schoolId);
  const preparedImage = await prepareGalleryImage(image.buffer, imageMaxMb);
  // Reserve the existing kind of record ID for the storage key, then upload outside a database transaction.
  const { id } = await announcements.reserve(schoolId, actorId, websiteMediaStoredSize(preparedImage), preparedImage.buffer.length);
  let upload: UploadResult | undefined;
  try {
    upload = await uploadAnnouncementImage(preparedImage, schoolId, id);
    const published = await announcements.publish(schoolId, id, upload.url, upload.storageType);
    revalidateWebsite(schoolId, "announcement");
    return display(published, schoolId);
  } catch (error) {
    try {
      // Only remove a reservation without a published image. A failed commit acknowledgement
      // does not prove the publication failed, so check before deleting the stored image.
      const row = await announcements.find(schoolId, id);
      if (!row?.imageUrl) {
        // Put may have succeeded remotely before its acknowledgement failed.
        // Keep the reservation if cleanup fails rather than leak uncounted bytes.
        await discardReservedWebsiteImage(schoolId, id, "announcements", preparedImage.mimetype);
        await announcements.discardUnpublished(schoolId, id);
      }
    } catch (cleanupError) {
      logger.warn({ err: cleanupError, schoolId, id }, "Could not clean up an unpublished announcement");
    }
    throw error;
  }
}

export async function toggle(schoolId: string, id: string, isActive: boolean) {
  const existing = await announcements.find(schoolId, id);
  if (!existing?.imageUrl) throw new NotFoundError("Announcement not found");

  const updated = await announcements.toggle(schoolId, id, isActive);
  revalidateWebsite(schoolId, "announcement");
  return display(updated, schoolId);
}

export async function remove(schoolId: string, id: string) {
  const existing = await announcements.find(schoolId, id);
  if (!existing?.imageUrl) throw new NotFoundError("Announcement not found");

  await deleteAnnouncementImage(existing.imageUrl, schoolId);
  await announcements.remove(schoolId, id);
  revalidateWebsite(schoolId, "announcement");
}
