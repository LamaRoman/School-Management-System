import { AppError } from "../../errors/errorHandler";
import logger from "../../utils/logger";
import prisma from "../../utils/prisma";
import { deleteLogo, uploadLogo } from "../upload/upload.service";

async function readSchoolLogo(schoolId: string) {
  const school = await prisma.school.findUnique({
    where: { id: schoolId, deleteAfter: null }, select: { logo: true },
  });
  if (!school) throw new AppError("School not found", 404);
  return school.logo;
}

async function saveSchoolLogo(schoolId: string, previous: string | null, logo: string | null) {
  const saved = await prisma.school.updateMany({
    where: { id: schoolId, deleteAfter: null, logo: previous },
    data: { logo },
  });
  if (!saved.count) throw new AppError("The school or logo changed. Refresh and try again.", 409);
}

async function deleteUnusedLogo(schoolId: string, logo: string | null) {
  if (!logo?.startsWith("https://")) return;
  try {
    // Check the current database state, including when a write returned an
    // error and the caller cannot know whether it committed.
    const referenced = await prisma.school.findFirst({ where: { logo }, select: { id: true } });
    if (!referenced) await deleteLogo(logo, schoolId);
  } catch (err) {
    logger.warn({ err, schoolId }, "Could not clean up an unreferenced logo");
  }
}

export async function replaceSchoolLogo(schoolId: string, file: { buffer: Buffer; mimetype: string }) {
  const previous = await readSchoolLogo(schoolId);
  const replacement = await uploadLogo(file.buffer, file.mimetype, schoolId);
  try {
    await saveSchoolLogo(schoolId, previous, replacement.url);
  } catch (err) {
    if (replacement.url !== previous) await deleteUnusedLogo(schoolId, replacement.url);
    throw err;
  }
  if (previous !== replacement.url) await deleteUnusedLogo(schoolId, previous);
  return { logo: replacement.url, storageType: replacement.storageType };
}

export async function removeSchoolLogo(schoolId: string) {
  const previous = await readSchoolLogo(schoolId);
  await saveSchoolLogo(schoolId, previous, null);
  await deleteUnusedLogo(schoolId, previous);
}
