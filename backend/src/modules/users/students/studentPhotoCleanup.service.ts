import type { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import logger from "../../../utils/logger";
import { ConflictError } from "../../../errors/ConflictError";
import { ownedMediaKey,purgeStudentPhotoObjects } from "../../upload/upload.service";
export async function enqueueStudentPhotoCleanup(tx:Prisma.TransactionClient,schoolId:string,studentId:string,photos:(string|null|undefined)[]) {
  const stored=photos.filter((photo):photo is string=>!!photo&&!photo.startsWith("data:image/"));
  if(stored.some(photo=>!ownedMediaKey(photo,schoolId,"students")))throw new ConflictError("Review the stored student photo before deletion; its private storage location could not be verified.");
  if(!process.env.AWS_S3_BUCKET)return false;
  const objectKeys=[...new Set(photos.flatMap(photo=>{const key=photo?ownedMediaKey(photo,schoolId,"students"):null;return key?[key]:[]}))];
  await tx.studentPhotoCleanup.upsert({where:{schoolId_studentId:{schoolId,studentId}},create:{schoolId,studentId,objectKeys},update:{objectKeys}});
  return true;
}
export async function processStudentPhotoCleanup(purge=purgeStudentPhotoObjects,now=new Date()) {
  const jobs=await prisma.studentPhotoCleanup.findMany({where:{nextAttemptAt:{lte:now}},orderBy:{nextAttemptAt:"asc"},take:25});
  for(const job of jobs){
    // Claim with a short lease; retries are idempotent and no other student is affected.
    const claim=await prisma.studentPhotoCleanup.updateMany({where:{id:job.id,schoolId:job.schoolId,nextAttemptAt:{lte:now}},data:{nextAttemptAt:new Date(now.getTime()+15*60*1000)}});
    if(!claim.count)continue;
    try{await purge(job.schoolId,job.studentId,job.objectKeys);await prisma.studentPhotoCleanup.deleteMany({where:{id:job.id,schoolId:job.schoolId}});}
    catch{logger.warn({cleanupId:job.id},"Student photo cleanup pending retry");}
  }
}
