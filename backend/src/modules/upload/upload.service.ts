/**
 * Upload Service — S3 for production, base64 for dev fallback
 *
 * If AWS_S3_BUCKET is set, uploads go to S3 and return a canonical object reference.
 * Otherwise, the file is stored as a base64 data URL in the database.
 *
 * The S3 client is initialized on the first upload so deployments without
 * object storage can use the existing fallback.
 */

import { S3Client, PutObjectCommand, DeleteObjectCommand, DeleteObjectsCommand, ListObjectVersionsCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { AppError } from "../../errors/errorHandler";
import logger from "../../utils/logger";

let s3: S3Client | null = null;
let s3Checked = false;

function getS3(): { client: S3Client; bucket: string; region: string } | null {
  if (s3Checked) {
    return s3
      ? { client: s3, bucket: process.env.AWS_S3_BUCKET!, region: process.env.AWS_S3_REGION || "ap-south-1" }
      : null;
  }
  s3Checked = true;

  const bucket = process.env.AWS_S3_BUCKET;
  const region = process.env.AWS_S3_REGION || "ap-south-1";
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;

  if (bucket && accessKeyId && secretAccessKey) {
    s3 = new S3Client({ region, credentials: { accessKeyId, secretAccessKey } });
    logger.info({ bucket, region }, "S3 upload enabled");
    return { client: s3, bucket, region };
  }

  logger.info("S3 not configured — uploads will use base64 (dev mode)");
  return null;
}

export type OwnedMediaFolder = "logos" | "gallery" | "announcements" | "students";
const IMAGE_EXTENSIONS = /\.(?:png|jpe?g|webp|gif)$/i;
const SAFE_IMAGE_TYPE = /^image\/(?:png|jpeg|webp|gif)$/i;

/** Accept only canonical persisted references for the exact configured bucket
 * and tenant folder. Never accept signed URLs, arbitrary hosts or nested keys. */
export function ownedMediaKey(value: string, schoolId: string, folder: OwnedMediaFolder): string | null {
  const bucket = process.env.AWS_S3_BUCKET;
  const region = process.env.AWS_S3_REGION || "ap-south-1";
  if (!bucket || !/^[A-Za-z0-9_-]+$/.test(schoolId)) return null;
  const prefix = `https://${bucket}.s3.${region}.amazonaws.com/${folder}/${schoolId}/`;
  if (!value.startsWith(prefix)) return null;
  const file = value.slice(prefix.length);
  if (!/^[A-Za-z0-9_-]+\.(?:png|jpe?g|webp|gif)$/i.test(file)) return null;
  return `${folder}/${schoolId}/${file}`;
}
function safeDataImage(value: string, maxBytes: number): boolean {
  const match = /^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(value);
  return !!match && match[1].length <= 4 * Math.ceil(maxBytes / 3) &&
    Buffer.from(match[1], "base64").length <= maxBytes;
}
export function isOwnedMediaReference(value: string, schoolId: string, folder: OwnedMediaFolder) {
  return !!ownedMediaKey(value, schoolId, folder);
}

/** Authenticated inline reads for small private photos/print logos. No remote
 * fetch by arbitrary URL; only a validated DB-owned object and bounded bytes. */
export async function privateMediaDataUri(value: string | null | undefined, schoolId: string, folder: "students" | "logos"): Promise<string | null> {
  if (!value) return null;
  const maxBytes = folder === "students" ? 300 * 1024 : 2 * 1024 * 1024;
  if (safeDataImage(value, maxBytes)) return value;
  const key = ownedMediaKey(value, schoolId, folder);
  if (!key) return null;
  const cfg = getS3();
  if (!cfg) return null;
  try {
    const result = await cfg.client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key }));
    if (!result.Body || !result.ContentType || !SAFE_IMAGE_TYPE.test(result.ContentType) ||
      !result.ContentLength || result.ContentLength > maxBytes || !IMAGE_EXTENSIONS.test(key)) {
      if (result.Body && "destroy" in result.Body && typeof result.Body.destroy === "function") result.Body.destroy();
      return null;
    }
    const bytes = Buffer.from(await result.Body.transformToByteArray());
    if (bytes.length !== result.ContentLength || bytes.length > maxBytes) return null;
    return `data:${result.ContentType};base64,${bytes.toString("base64")}`;
  } catch {
    // Do not surface a private object URL, provider message or credential.
    logger.warn("Private media is unavailable");
    return null;
  }
}
export async function withPrivateLogo<T extends { logo?: string | null }>(value: T, schoolId: string): Promise<T> {
  if (!("logo" in value)) return value;
  return { ...value, logo: await privateMediaDataUri(value.logo, schoolId, "logos") };
}

/** Only server-owned published/admin record references can be signed. Signed
 * GETs never enter the database, and cache directives override legacy objects. */
export async function signedOwnedMedia(value: string, schoolId: string, folder: "gallery" | "announcements" | "logos", expiresIn = 900): Promise<string | null> {
  if (safeDataImage(value, (folder === "logos" ? 2 : 30) * 1024 * 1024)) return value;
  const key = ownedMediaKey(value, schoolId, folder);
  const cfg = key ? getS3() : null;
  if (!key || !cfg) return null;
  try {
    return await getSignedUrl(cfg.client, new GetObjectCommand({
      Bucket: cfg.bucket, Key: key, ResponseCacheControl: "private, no-store",
    }), { expiresIn });
  } catch {
    logger.warn("Media signature unavailable");
    return null;
  }
}

/** Stable external API origin, not derived from a request Host header. Required
 * when website publication uses S3. Legacy inline images need no setting. */
export function publicMediaUrl(value: string, schoolId: string, folder: "gallery" | "announcements", identifier: string, id: string): string | null {
  if (safeDataImage(value, 30 * 1024 * 1024)) return value;
  if (!ownedMediaKey(value, schoolId, folder)) return null;
  const configured = process.env.PUBLIC_MEDIA_BASE_URL;
  if (!configured) throw new AppError("Public image delivery is not configured.", 503);
  let base: URL;
  try { base = new URL(configured); } catch { throw new AppError("Public image delivery is not configured.", 503); }
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
    throw new AppError("Public image delivery is not configured.", 503);
  }
  return `${base.origin}/public/${folder}/${encodeURIComponent(identifier)}/${encodeURIComponent(id)}/image`;
}

export interface UploadResult {
  url: string;
  storageType: "s3" | "base64";
  display?: string; // response-only bytes, never a persistence reference
}

/**
 * Upload a school logo.
 * @param fileBuffer - The raw file buffer (from multer)
 * @param schoolId   - Used to namespace the S3 key
 */
export async function uploadLogo(
  fileBuffer: Buffer,
  schoolId: string
): Promise<UploadResult> {
  const { buffer, mimetype } = await prepareImage(fileBuffer, "logo");
  const s3Config = getS3();

  if (s3Config) {
    const ext = mimetype.split("/")[1];
    const key = `logos/${schoolId}/${randomUUID()}.${ext}`;

    await s3Config.client.send(
      new PutObjectCommand({
        Bucket: s3Config.bucket,
        Key: key,
        Body: buffer,
        ContentType: mimetype,
        CacheControl: "public, max-age=31536000",
      })
    );

    const url = `https://${s3Config.bucket}.s3.${s3Config.region}.amazonaws.com/${key}`;
    return { url, storageType: "s3", display: `data:${mimetype};base64,${buffer.toString("base64")}` };
  }

  // Dev fallback: base64
  const base64 = `data:${mimetype};base64,${buffer.toString("base64")}`;
  return { url: base64, storageType: "base64" };
}

/**
 * Delete a logo from S3 (no-op for base64).
 */
export async function deleteLogo(logoUrl: string, schoolId: string): Promise<void> {
  const s3Config = getS3();
  if (!s3Config || !logoUrl.includes(".amazonaws.com/")) return;

  try {
    const key = ownedMediaKey(logoUrl, schoolId, "logos");
    if (key) await s3Config.client.send(new DeleteObjectCommand({ Bucket: s3Config.bucket, Key: key }));
  } catch (err) {
    logger.warn({ err, schoolId }, "Failed to delete old logo from S3");
  }
}

const MEDIA_MIB = 1024 * 1024;
export const WEBSITE_MEDIA_MAX_RAW_IMAGE_BYTES = 15 * MEDIA_MIB;
export const WEBSITE_MEDIA_MAX_RAW_BATCH_BYTES = 30 * MEDIA_MIB;
export const DEFAULT_WEBSITE_MEDIA_IMAGE_MAX_MB = 2;
export const WEBSITE_MEDIA_MAX_DECODED_PIXELS = 48_000_000;
const GALLERY_QUALITY_LEVELS = [86, 80] as const;
const GALLERY_MIN_DIMENSION = 1280;

export function websiteMediaImageMaxMb(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 15
    ? value : DEFAULT_WEBSITE_MEDIA_IMAGE_MAX_MB;
}

const imageMimeTypes = new Map([
  ["jpeg", "image/jpeg"], ["png", "image/png"], ["webp", "image/webp"],
  ["gif", "image/gif"], ["tiff", "image/tiff"], ["heif", "image/heic"], ["svg", "image/svg+xml"],
]);

type PreparedImage = { buffer: Buffer; mimetype: string };

async function prepareImage(fileBuffer: Buffer, target: "logo"): Promise<PreparedImage> {
  try {
    const image = sharp(fileBuffer, { animated: target === "logo" });
    const { format, compression } = await image.metadata();
    const mimetype = imageMimeTypes.get(format);
    if (!mimetype) throw new Error("Unsupported image format");

    if (format === "svg") return { buffer: await image.png().toBuffer(), mimetype: "image/png" };

    // Decode the pixels before preserving the original raster file and its animation, if any.
    await image.stats();
    return { buffer: fileBuffer, mimetype: format === "heif" && compression === "av1" ? "image/avif" : mimetype };
  } catch {
    throw new AppError("Upload a valid image in a supported format.");
  }
}

export async function prepareGalleryImage(
  fileBuffer: Buffer, configuredImageMaxMb = DEFAULT_WEBSITE_MEDIA_IMAGE_MAX_MB,
): Promise<PreparedImage> {
  if (fileBuffer.length > WEBSITE_MEDIA_MAX_RAW_IMAGE_BYTES) {
    throw new AppError("Each source website image must be at most 15 MiB.", 413);
  }
  const targetMb = websiteMediaImageMaxMb(configuredImageMaxMb);
  const targetBytes = targetMb * MEDIA_MIB;
  try {
    // Decode once per encoder attempt with Sharp's pixel safety limit and
    // flatten animated formats to their first frame; no video/animation
    // is stored on the public website.
    const source = sharp(fileBuffer, { animated: false, limitInputPixels: WEBSITE_MEDIA_MAX_DECODED_PIXELS });
    const { format, width, height } = await source.metadata();
    if (!format || !imageMimeTypes.has(format) || !width || !height) throw new Error("Unsupported image format");
    if (width * height > WEBSITE_MEDIA_MAX_DECODED_PIXELS) throw new Error("Image dimensions too large");

    // Preserve generous dimensions initially, especially for larger configured
    // image allowances. If a detailed image misses the target, prefer moderate downscaling
    // over an unacceptably low WebP quality. Never upscale or go below a
    // 1280px long edge for an original that is at least that large.
    const preferredDimension = Math.min(4096, Math.max(1920, Math.floor(2560 * Math.sqrt(targetMb / 2))));
    let dimension = Math.min(Math.max(width, height), preferredDimension);
    const floor = Math.min(dimension, GALLERY_MIN_DIMENSION);
    for (let round = 0; round < 5; round++) {
      let smallest = Infinity;
      for (const quality of GALLERY_QUALITY_LEVELS) {
        const buffer = await source.clone().rotate()
          .resize({ width: dimension, height: dimension, fit: "inside", withoutEnlargement: true })
          .webp({ quality }).toBuffer();
        if (buffer.length <= targetBytes) return { buffer, mimetype: "image/webp" };
        smallest = Math.min(smallest, buffer.length);
      }
      if (dimension <= floor) break;
      // The payload roughly tracks the pixel count. Apply a conservative
      // scale and require at least a 10% step for progress without excessive
      // iterative encoding on a resource-constrained server.
      const scale = Math.min(0.9, Math.sqrt(targetBytes / smallest) * 0.92);
      dimension = Math.max(floor, Math.floor(dimension * scale));
    }
  } catch {
    throw new AppError("Upload a valid image in a supported format.");
  }
  // A pathological source that cannot meet its target without degrading
  // further is rejected rather than silently producing a poor-quality photo.
  throw new AppError(`Image could not be optimized to the configured ${targetMb} MiB limit without excessive quality loss. Try a smaller source image.`, 413);
}

/** Exact persistent payload size: JPEG/PNG sources become WebP, and the
 * database fallback must account for its base64 encoding and MIME prefix. */
export function websiteMediaStoredSize(image: PreparedImage): number {
  if (getS3()) return image.buffer.length;
  return Buffer.byteLength(`data:${image.mimetype};base64,`) + 4 * Math.ceil(image.buffer.length / 3);
}


/**
 * Upload a gallery photo.
 * @param compressed - Validated WebP image
 * @param schoolId   - Used to namespace the S3 key
 * @param photoId    - Used to make the S3 key unique per photo
 */
export async function uploadGalleryPhoto(
  compressed: PreparedImage,
  schoolId: string,
  photoId: string
): Promise<UploadResult> {
  const s3Config = getS3();

  if (s3Config) {
    const ext = compressed.mimetype.split("/")[1];
    const key = `gallery/${schoolId}/${photoId}.${ext}`;

    await s3Config.client.send(
      new PutObjectCommand({
        Bucket: s3Config.bucket,
        Key: key,
        Body: compressed.buffer,
        ContentType: compressed.mimetype,
        CacheControl: "public, max-age=31536000",
      })
    );

    const url = `https://${s3Config.bucket}.s3.${s3Config.region}.amazonaws.com/${key}`;
    return { url, storageType: "s3" };
  }

  // Dev fallback: base64
  const base64 = `data:${compressed.mimetype};base64,${compressed.buffer.toString("base64")}`;
  return { url: base64, storageType: "base64" };
}

/**
 * Delete a gallery photo from S3 (no-op for base64).
 */
export async function deleteGalleryPhoto(photoUrl: string, schoolId: string): Promise<void> {
  await deleteOwnedWebsiteImage(photoUrl, schoolId, "gallery");
}

/** Delete by known owned prefix/ID even when the Put request failed before
 * returning a URL. This is safe for a fresh reservation's immutable key. */
export async function discardReservedWebsiteImage(
  schoolId: string, id: string, folder: "gallery" | "announcements", mimetype: string,
): Promise<void> {
  const config = getS3();
  if (!config) return;
  await config.client.send(new DeleteObjectCommand({
    Bucket: config.bucket,
    Key: `${folder}/${schoolId}/${id}.${mimetype.split("/")[1]}`,
  }));
}

async function deleteOwnedWebsiteImage(
  value: string, schoolId: string, folder: "gallery" | "announcements",
): Promise<void> {
  if (!value || value.startsWith("data:")) return;
  const config = getS3();
  if (!config) {
    // A stored S3 image remains allocated until object storage is accessible.
    if (value.includes(".amazonaws.com/")) throw new AppError("Object storage is not available. Try again later.", 503);
    return;
  }
  const key = ownedMediaKey(value, schoolId, folder);
  if (!key) return;
  // Do not free the reservation/usage if object deletion failed.
  await config.client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
}

/**
 * Upload a homepage announcement image.
 * @param compressed    - Validated WebP image
 * @param schoolId      - Used to namespace the S3 key
 * @param announcementId - Used to make the S3 key unique per announcement
 */
export async function uploadAnnouncementImage(
  compressed: PreparedImage,
  schoolId: string,
  announcementId: string
): Promise<UploadResult> {
  const s3Config = getS3();

  if (s3Config) {
    const ext = compressed.mimetype.split("/")[1];
    const key = `announcements/${schoolId}/${announcementId}.${ext}`;

    await s3Config.client.send(
      new PutObjectCommand({
        Bucket: s3Config.bucket,
        Key: key,
        Body: compressed.buffer,
        ContentType: compressed.mimetype,
        CacheControl: "public, max-age=31536000",
      })
    );

    const url = `https://${s3Config.bucket}.s3.${s3Config.region}.amazonaws.com/${key}`;
    return { url, storageType: "s3" };
  }

  // Dev fallback: base64
  const base64 = `data:${compressed.mimetype};base64,${compressed.buffer.toString("base64")}`;
  return { url: base64, storageType: "base64" };
}

/**
 * Delete an announcement image from S3 (no-op for base64).
 */
export async function deleteAnnouncementImage(imageUrl: string, schoolId: string): Promise<void> {
  await deleteOwnedWebsiteImage(imageUrl, schoolId, "announcements");
}

// ─── Student photos ─────────────────────────────────────
const STUDENT_PHOTO_LIMIT = 300 * 1024;


// Check the decoded bytes before creating the student or replacing a stored photo.
export async function validateStudentPhoto(value: string) {
  const prefix = /^data:image\/(jpeg|png|webp);base64,/.exec(value);
  const message = "Upload a valid optimized JPEG, PNG or WebP photo under 300 KB.";
  if (!prefix) throw new AppError(message);
  const encoded = value.slice(prefix[0].length);
  if (encoded.length > 4 * Math.ceil(STUDENT_PHOTO_LIMIT / 3)) throw new AppError(message);
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.length >= STUDENT_PHOTO_LIMIT || bytes.toString("base64") !== encoded) {
    throw new AppError(message);
  }
  try {
    const image = sharp(bytes, { limitInputPixels: 16_000_000 });
    const { format } = await image.metadata();
    if (format !== prefix[1]) throw new Error("Unexpected image format");
    await image.raw().toBuffer();
  } catch {
    throw new AppError(message);
  }
}

export function isBase64DataUri(value: string): boolean {
  return value.startsWith("data:");
}

function parseDataUri(dataUri: string): { buffer: Buffer; mimetype: string } {
  const match = dataUri.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) throw new Error("Invalid data URI");
  return { buffer: Buffer.from(match[2], "base64"), mimetype: match[1] };
}

export async function uploadStudentPhoto(
  dataUri: string,
  schoolId: string,
  studentId: string
): Promise<UploadResult> {
  // The browser has optimized the image. Store those bytes without another lossy encode.
  const { buffer, mimetype } = parseDataUri(dataUri);
  const s3Config = getS3();

  if (s3Config) {
    const ext = mimetype.split("/")[1];
    const key = `students/${schoolId}/${studentId}-${randomUUID()}.${ext}`;

    await s3Config.client.send(
      new PutObjectCommand({
        Bucket: s3Config.bucket,
        Key: key,
        Body: buffer,
        ContentType: mimetype,
        CacheControl: "private, no-store",
      })
    );

    return {
      url: `https://${s3Config.bucket}.s3.${s3Config.region}.amazonaws.com/${key}`,
      storageType: "s3",
    };
  }

  return { url: dataUri, storageType: "base64" };
}

export async function deleteStudentPhoto(photoUrl: string, schoolId: string): Promise<void> {
  const s3Config = getS3();
  if (!s3Config || !photoUrl.includes(".amazonaws.com/")) return;

  try {
    const key = ownedMediaKey(photoUrl, schoolId, "students");
    if (key) {
      await s3Config.client.send(new DeleteObjectCommand({ Bucket: s3Config.bucket, Key: key }));
    }
  } catch {
    // best-effort
  }
}
// Delete originals, older versions, and delete markers under this school's
// application-owned prefixes. A single-object delete can leave earlier versions.
export async function purgeSchoolUploads(schoolId: string, requiresStorage: boolean): Promise<void> {
  const config = getS3();
  if (!config) {
    if (requiresStorage || process.env.AWS_S3_BUCKET) throw new Error("S3 credentials are required to delete school uploads");
    return;
  }
  for (const folder of ["logos", "gallery", "announcements", "students"]) {
    const prefix = `${folder}/${schoolId}/`;
    while (true) {
      const page = await config.client.send(new ListObjectVersionsCommand({ Bucket: config.bucket, Prefix: prefix }));
      const objects = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]
        .map(({ Key, VersionId }) => ({ Key, VersionId }));
      if (!objects.length) break;
      const result = await config.client.send(new DeleteObjectsCommand({
        Bucket: config.bucket, Delete: { Objects: objects, Quiet: true },
      }));
      if (result.Errors?.length) throw new Error(`Unable to delete school uploads under ${prefix} (${result.Errors[0].Code ?? "unknown error"})`);
    }
  }
}

export async function purgeStudentPhotoObjects(schoolId:string, studentId:string, objectKeys:string[]):Promise<void> {
  if(!/^[A-Za-z0-9_-]+$/.test(schoolId)||!/^[A-Za-z0-9_-]+$/.test(studentId)) throw new Error("Invalid student media scope");
  const config=getS3();if(!config)throw new Error("Private storage is temporarily unavailable");
  const base=`students/${schoolId}/`,studentPrefix=`${base}${studentId}-`;
  const validKey=(key:string)=>key.startsWith(base)&&/^[A-Za-z0-9_-]+\.(?:png|jpe?g|webp|gif)$/i.test(key.slice(base.length));
  if(objectKeys.some(key=>!validKey(key)))throw new Error("Invalid student media key");
  const exact=new Set(objectKeys), prefixes=[studentPrefix,...objectKeys.filter(k=>!k.startsWith(studentPrefix))];
  for(const prefix of new Set(prefixes)){
    let batches=0;
    while(true){
      if(++batches>100)throw new Error("Student photo cleanup will continue on the next retry");
      let keyMarker:string|undefined,versionMarker:string|undefined;let found=false;
      do{
        const page=await config.client.send(new ListObjectVersionsCommand({Bucket:config.bucket,Prefix:prefix,KeyMarker:keyMarker,VersionIdMarker:versionMarker}));
        const objects=[...(page.Versions??[]),...(page.DeleteMarkers??[])].filter(o=>o.Key&&validKey(o.Key)&&(o.Key.startsWith(studentPrefix)||exact.has(o.Key))).map(({Key,VersionId})=>({Key,VersionId}));
        if(objects.length){const result=await config.client.send(new DeleteObjectsCommand({Bucket:config.bucket,Delete:{Objects:objects,Quiet:true}}));if(result.Errors?.length)throw new Error("Private photo removal did not complete");found=true;break;}
        if(!page.IsTruncated)break; keyMarker=page.NextKeyMarker;versionMarker=page.NextVersionIdMarker;if(!keyMarker)throw new Error("Private photo listing incomplete");
      }while(true);
      if(!found)break;
    }
  }
}
