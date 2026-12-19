import { NotFoundError } from "../../../errors/NotFoundError";
import logger from "../../../utils/logger";
import { deleteAnnouncementImage, uploadAnnouncementImage, type UploadResult } from "../../upload/upload.service";
import * as announcements from "./announcement.repository";
import { revalidateWebsite } from "../website/websiteRevalidate.service";

export function list(schoolId: string) {
  return announcements.list(schoolId);
}

export function getPublic(identifier: string) {
  return announcements.findPublic(identifier);
}

export async function create(schoolId: string, actorId: string, image: { buffer: Buffer; mimetype: string }) {
  // Reserve the existing kind of record ID for the storage key, then upload outside a database transaction.
  const { id } = await announcements.reserve(schoolId, actorId);
  let upload: UploadResult | undefined;
  try {
    upload = await uploadAnnouncementImage(image.buffer, image.mimetype, schoolId, id);
    const published = await announcements.publish(schoolId, id, upload.url, upload.storageType);
    revalidateWebsite(schoolId, "announcement");
    return published;
  } catch (error) {
    try {
      // Only remove a reservation without a published image. A failed commit acknowledgement
      // does not prove the publication failed, so check before deleting the stored image.
      const discarded = await announcements.discardUnpublished(schoolId, id);
      if (upload && (discarded.count || !await announcements.find(schoolId, id))) {
        await deleteAnnouncementImage(upload.url);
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
  return updated;
}

export async function remove(schoolId: string, id: string) {
  const existing = await announcements.find(schoolId, id);
  if (!existing) throw new NotFoundError("Announcement not found");

  await deleteAnnouncementImage(existing.imageUrl);
  await announcements.remove(schoolId, id);
  revalidateWebsite(schoolId, "announcement");
}
