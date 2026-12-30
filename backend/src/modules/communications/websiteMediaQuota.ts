import type { Prisma } from "@prisma/client";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { ForbiddenError } from "../../errors/ForbiddenError";
import type { Entitlements } from "../subscriptions/subscription.policy";
import prisma from "../../utils/prisma";
import { getSchoolEntitlements } from "../subscriptions/subscription.service";
import { websiteMediaImageMaxMb } from "../upload/upload.service";

export const MIB = 1024 * 1024;

// Existing remote images may have been uploaded before byte accounting.
// Charge them conservatively: the prior 1920px WebP pipeline had no output
// cap; 16 MiB covers even an uncompressed 1920 x 1920 RGBA image.
export const LEGACY_MEDIA_BYTES = 16 * MIB;

export type WebsiteMediaUsage = { usedBytes: number; limitBytes: number; imageMaxMb: number };

// Keep data URIs on the database side: fetching them into Node just to count
// their bytes would defeat the purpose of a memory/space guard.
export async function readWebsiteMediaUsedBytes(schoolId: string, tx: Prisma.TransactionClient = prisma): Promise<number> {
  const rows = await tx.$queryRaw<{ used: bigint }[]>`
    SELECT COALESCE(SUM(media_bytes), 0)::bigint AS used
    FROM (
      SELECT CASE
        WHEN size_bytes > 0 THEN size_bytes::bigint
        WHEN storage_type = 'base64' AND url LIKE 'data:%;base64,%' THEN octet_length(url)::bigint
        ELSE ${LEGACY_MEDIA_BYTES}::bigint
      END AS media_bytes
      FROM gallery_photos WHERE school_id = ${schoolId}
      UNION ALL
      SELECT CASE
        WHEN size_bytes > 0 THEN size_bytes::bigint
        WHEN storage_type = 'base64' AND image_url LIKE 'data:%;base64,%' THEN octet_length(image_url)::bigint
        ELSE ${LEGACY_MEDIA_BYTES}::bigint
      END AS media_bytes
      FROM announcements WHERE school_id = ${schoolId}
    ) AS media
  `;
  return Number(rows[0]?.used ?? 0);
}

export async function getWebsiteMediaUsage(schoolId: string, tx: Prisma.TransactionClient = prisma): Promise<WebsiteMediaUsage> {
  return mediaUsage(schoolId, tx, await getSchoolEntitlements(schoolId, tx));
}

async function mediaUsage(schoolId: string, tx: Prisma.TransactionClient, entitlements: Entitlements): Promise<WebsiteMediaUsage> {
  const quota = entitlements.galleryQuotaMb;
  // Fail closed rather than interpreting a malformed allowance as unlimited.
  const limitBytes = Number.isSafeInteger(quota) && quota >= 0 && Number.isSafeInteger(quota * MIB)
    ? quota * MIB : 0;
  return { usedBytes: await readWebsiteMediaUsedBytes(schoolId, tx), limitBytes, imageMaxMb: websiteMediaImageMaxMb(entitlements.galleryImageMaxMb) };
}

export function assertWebsiteMediaCapacity(usage: Pick<WebsiteMediaUsage, "usedBytes" | "limitBytes">, requestedBytes: number): void {
  if (!Number.isSafeInteger(requestedBytes) || requestedBytes <= 0 ||
      !Number.isSafeInteger(usage.usedBytes) || usage.usedBytes < 0 ||
      !Number.isSafeInteger(usage.limitBytes) || usage.limitBytes < 0 ||
      requestedBytes > usage.limitBytes - usage.usedBytes) {
    throw new BusinessRuleError("School website media storage allowance exceeded. Delete unused gallery or announcement images, or contact your administrator to increase the limit.");
  }
}

function assertWebsiteMediaWriteAccess(entitlements: Pick<Entitlements, "readOnly" | "features">): void {
  if (entitlements.readOnly || !entitlements.features.includes("WEBSITE")) {
    throw new ForbiddenError("Website media requires an active writable Pro subscription.");
  }
}

export async function getWebsiteMediaImageMaxMb(schoolId: string): Promise<number> {
  const entitlements = await getSchoolEntitlements(schoolId);
  // Fail before CPU-heavy image decoding if access changed after auth.
  assertWebsiteMediaWriteAccess(entitlements);
  return websiteMediaImageMaxMb(entitlements.galleryImageMaxMb);
}

// Call only inside the same transaction that inserts the reservation(s).
// The school row serializes concurrent gallery and announcement uploads; the
// next transaction sees all reserved bytes, including unfinished uploads.
export async function reserveWebsiteMediaCapacity(
  tx: Prisma.TransactionClient, schoolId: string, requestedBytes: number, compressedImageSizes: number[] = [],
) {
  await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR NO KEY UPDATE`;
  const entitlements = await getSchoolEntitlements(schoolId, tx);
  assertWebsiteMediaWriteAccess(entitlements);
  const usage = await mediaUsage(schoolId, tx, entitlements);
  // The allowed image size may have changed while image decoding was in
  // flight. Recheck the actual WebP payload (not base64 overhead) under the
  // same lock and require a fresh optimization if the limit was reduced.
  if (compressedImageSizes.some(size => !Number.isSafeInteger(size) || size <= 0 || size > usage.imageMaxMb * MIB)) {
    throw new BusinessRuleError("Image exceeds the school's current optimized image limit. Try the upload again.");
  }
  assertWebsiteMediaCapacity(usage, requestedBytes);
  return usage;
}
