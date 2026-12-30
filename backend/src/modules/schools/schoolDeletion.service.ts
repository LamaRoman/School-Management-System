import { ConflictError } from "../../errors/ConflictError";
import logger from "../../utils/logger";
import { invalidatePublicOriginsCache } from "../communications/website/publicOrigins.service";
import { purgeSchoolUploads } from "../upload/upload.service";
import * as schools from "./schoolDeletion.repository";

const RETENTION_MS = 14 * 24 * 60 * 60 * 1000;

export async function scheduleSchoolDeletion(schoolId: string, now = new Date()) {
  const deleteAfter = await schools.schedule(schoolId, new Date(now.getTime() + RETENTION_MS));
  invalidatePublicOriginsCache();
  return deleteAfter;
}

export async function cancelSchoolDeletion(schoolId: string) {
  const school = await schools.cancel(schoolId);
  invalidatePublicOriginsCache();
  return school;
}

export async function deleteSchoolNow(schoolId: string) {
  const due = await schools.expedite(schoolId);
  invalidatePublicOriginsCache();
  try {
    await schools.purge(schoolId, due, purgeSchoolUploads);
    return { deleted: true };
  } catch (err) {
    logger.error({ err, schoolId }, "Immediate school deletion pending retry");
    throw new ConflictError("Deletion has started and cannot be withdrawn. Cleanup is pending; the deletion worker will retry.");
  }
}

export async function purgeDueSchools(now = new Date()) {
  const due = await schools.findDueSchools(now);
  for (const { id: schoolId } of due) {
    try {
      if (await schools.purge(schoolId, now, purgeSchoolUploads)) logger.info({ schoolId }, "School permanently deleted");
    } catch (err) {
      logger.error({ err, schoolId }, "School deletion failed and will be retried");
    }
  }
}
