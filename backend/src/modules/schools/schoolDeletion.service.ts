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

export async function purgeDueSchools(now = new Date()) {
  const due = await schools.findDueSchools(now);
  for (const { id: schoolId, logo } of due) {
    try {
      const hasUploads = await schools.hasStoredUploads(schoolId);
      // Keep the school queued if storage deletion fails so the next run can retry it.
      await purgeSchoolUploads(schoolId, Boolean(logo?.includes(".amazonaws.com/") || hasUploads));

      if (await schools.purge(schoolId, now)) logger.info({ schoolId }, "School permanently deleted");
    } catch (err) {
      logger.error({ err, schoolId }, "School deletion failed and will be retried");
    }
  }
}
