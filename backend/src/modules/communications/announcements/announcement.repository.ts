import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { publicSchoolByIdentifier } from "../website/publicContent.repository";
import { reserveWebsiteMediaCapacity } from "../websiteMediaQuota";

function scopedAnnouncement(schoolId: string, id: string) {
  return { id, schoolId };
}

export function list(schoolId: string) {
  return prisma.announcement.findMany({ where: { schoolId, imageUrl: { not: "" } }, orderBy: { createdAt: "desc" } });
}

export function find(schoolId: string, id: string) {
  return prisma.announcement.findUnique({ where: scopedAnnouncement(schoolId, id) });
}

export function findPublic(identifier: string) {
  return prisma.announcement.findFirst({
    where: { isActive: true, imageUrl: { not: "" }, school: publicSchoolByIdentifier(identifier) },
    orderBy: { createdAt: "desc" },
    select: { schoolId: true, id: true, imageUrl: true },
  });
}

export function reserve(schoolId: string, createdById: string, sizeBytes: number, compressedSize: number) {
  return prisma.$transaction(async tx => {
    await reserveWebsiteMediaCapacity(tx, schoolId, sizeBytes, [compressedSize]);
    return tx.announcement.create({
      data: { schoolId, imageUrl: "", storageType: "base64", isActive: false, createdById, sizeBytes },
      select: { id: true },
    });
  });
}

export function discardUnpublished(schoolId: string, id: string) {
  return prisma.announcement.deleteMany({
    where: { ...scopedAnnouncement(schoolId, id), imageUrl: "" },
  });
}

function updateWithPublicationLock(schoolId: string, id: string, data: Prisma.AnnouncementUpdateInput) {
  return prisma.$transaction(async tx => {
    if (data.isActive === true) {
      // Serialize publications and reactivations for one school, even when no row is active yet.
      await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR NO KEY UPDATE`;
      await tx.announcement.updateMany({
        where: { schoolId, isActive: true, id: { not: id } },
        data: { isActive: false },
      });
    }
    return tx.announcement.update({ where: scopedAnnouncement(schoolId, id), data });
  });
}

export function publish(schoolId: string, id: string, imageUrl: string, storageType: string) {
  return updateWithPublicationLock(schoolId, id, { imageUrl, storageType, isActive: true });
}

export function toggle(schoolId: string, id: string, isActive: boolean) {
  return updateWithPublicationLock(schoolId, id, { isActive });
}

export function remove(schoolId: string, id: string) {
  return prisma.announcement.delete({ where: scopedAnnouncement(schoolId, id) });
}

export function findPublicImage(identifier: string, id: string) {
  return prisma.announcement.findFirst({
    where: { id, isActive: true, imageUrl: { not: "" }, school: publicSchoolByIdentifier(identifier) },
    select: { schoolId: true, id: true, imageUrl: true },
  });
}
