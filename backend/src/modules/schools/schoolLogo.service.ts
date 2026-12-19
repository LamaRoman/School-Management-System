import { ConflictError } from "../../errors/ConflictError";
import { NotFoundError } from "../../errors/NotFoundError";
import logger from "../../utils/logger";
import * as schools from "./school.repository";
import { deleteLogo, uploadLogo } from "../upload/upload.service";

async function readSchoolLogo(schoolId: string) {
  const school = await schools.findLogo(schoolId);
  if (!school) throw new NotFoundError("School not found");
  return school.logo;
}

async function saveSchoolLogo(schoolId: string, previous: string | null, logo: string | null) {
  const saved = await schools.saveLogo(schoolId, previous, logo);
  if (!saved.count) throw new ConflictError("The school or logo changed. Refresh and try again.");
}

async function deleteUnusedLogo(schoolId: string, logo: string | null) {
  if (!logo?.startsWith("https://")) return;
  try {
    // Check the current database state, including when a write returned an
    // error and the caller cannot know whether it committed.
    if (!await schools.isLogoReferenced(logo)) await deleteLogo(logo, schoolId);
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
