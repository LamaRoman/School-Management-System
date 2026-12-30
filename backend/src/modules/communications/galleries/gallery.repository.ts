import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { publicSchoolByIdentifier } from "../website/publicContent.repository";
import type { UpdateGallery, UploadGallery } from "./gallery.validation";
import { reserveWebsiteMediaCapacity } from "../websiteMediaQuota";

const galleryOrder: Prisma.GalleryPhotoOrderByWithRelationInput[] = [
  { displayOrder: "asc" }, { createdAt: "desc" },
];

function scopedPhoto(schoolId: string, id: string) {
  return { id, schoolId };
}

export function list(schoolId: string) {
  return prisma.galleryPhoto.findMany({ where: { schoolId, url: { not: "" } }, orderBy: galleryOrder });
}

export function listPublic(identifier: string) {
  return prisma.galleryPhoto.findMany({
    where: { school: publicSchoolByIdentifier(identifier), url: { not: "" } },
    orderBy: galleryOrder,
    select: { schoolId: true, id: true, url: true, caption: true, description: true, displayOrder: true },
  });
}

export function find(schoolId: string, id: string) {
  return prisma.galleryPhoto.findFirst({ where: { ...scopedPhoto(schoolId, id), url: { not: "" } } });
}

export function reserveBatch(schoolId: string, createdById: string, info: UploadGallery, sizes: number[], compressedSizes: number[]) {
  return prisma.$transaction(async tx => {
    await reserveWebsiteMediaCapacity(tx, schoolId, sizes.reduce((sum, size) => sum + size, 0), compressedSizes);
    // Reserve the entire validated batch before beginning any storage I/O.
    const records: { id: string }[] = [];
    for (const sizeBytes of sizes) {
      records.push(await tx.galleryPhoto.create({
        data: { ...info, schoolId, url: "", storageType: "base64", createdById, sizeBytes },
        select: { id: true },
      }));
    }
    return records;
  });
}

export function saveUploads(schoolId: string, uploads: { id: string; url: string; storageType: string }[]) {
  return prisma.$transaction(async tx => {
    const rows = [];
    for (const { id, url, storageType } of uploads) {
      rows.push(await tx.galleryPhoto.update({
        where: { ...scopedPhoto(schoolId, id), url: "" }, data: { url, storageType },
      }));
    }
    return rows;
  });
}

export function discardUnpublished(schoolId: string, id: string) {
  return prisma.galleryPhoto.deleteMany({ where: { ...scopedPhoto(schoolId, id), url: "" } });
}

export function findReservation(schoolId: string, id: string) {
  return prisma.galleryPhoto.findUnique({ where: scopedPhoto(schoolId, id), select: { url: true } });
}

export function update(schoolId: string, id: string, data: UpdateGallery) {
  return prisma.galleryPhoto.update({ where: scopedPhoto(schoolId, id), data });
}

export function remove(schoolId: string, id: string) {
  return prisma.galleryPhoto.delete({ where: scopedPhoto(schoolId, id) });
}

export function findPublicImage(identifier: string, id: string) {
  return prisma.galleryPhoto.findFirst({
    where: { id, school: publicSchoolByIdentifier(identifier), url: { not: "" } },
    select: { schoolId: true, id: true, url: true },
  });
}
