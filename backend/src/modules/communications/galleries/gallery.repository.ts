import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { publicSchoolByIdentifier } from "../website/publicContent.repository";
import type { UpdateGallery, UploadGallery } from "./gallery.validation";

const galleryOrder: Prisma.GalleryPhotoOrderByWithRelationInput[] = [
  { displayOrder: "asc" }, { createdAt: "desc" },
];

function scopedPhoto(schoolId: string, id: string) {
  return { id, schoolId };
}

export function list(schoolId: string) {
  return prisma.galleryPhoto.findMany({ where: { schoolId }, orderBy: galleryOrder });
}

export function listPublic(identifier: string) {
  return prisma.galleryPhoto.findMany({
    where: { school: publicSchoolByIdentifier(identifier) },
    orderBy: galleryOrder,
    select: { id: true, url: true, caption: true, description: true, displayOrder: true },
  });
}

export function find(schoolId: string, id: string) {
  return prisma.galleryPhoto.findUnique({ where: scopedPhoto(schoolId, id) });
}

export function reserve(schoolId: string, createdById: string, info: UploadGallery) {
  return prisma.galleryPhoto.create({
    data: { ...info, schoolId, url: "", storageType: "base64", createdById },
    select: { id: true },
  });
}

export function saveUpload(schoolId: string, id: string, url: string, storageType: string) {
  return prisma.galleryPhoto.update({ where: scopedPhoto(schoolId, id), data: { url, storageType } });
}

export function update(schoolId: string, id: string, data: UpdateGallery) {
  return prisma.galleryPhoto.update({ where: scopedPhoto(schoolId, id), data });
}

export function remove(schoolId: string, id: string) {
  return prisma.galleryPhoto.delete({ where: scopedPhoto(schoolId, id) });
}
