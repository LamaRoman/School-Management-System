import multer from "multer";
import type { Request, RequestHandler } from "express";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { AppError } from "../../errors/errorHandler";
import { WEBSITE_MEDIA_MAX_RAW_IMAGE_BYTES, WEBSITE_MEDIA_MAX_RAW_BATCH_BYTES } from "../upload/upload.service";

// The per-image cap alone would let a 20-file batch hold 300 MiB of
// originals in RAM. Track streamed request bytes, not Content-Length, and
// fail clearly if a batch exceeds 30 MiB; clients can split large batches.
const batchBytes = new WeakMap<Request, number>();
const boundedMemoryStorage: multer.StorageEngine = {
  _handleFile(req, file, cb) {
    const chunks: Buffer[] = [];
    let size = 0;
    let complete = false;
    const finish = (error: Error | null) => {
      if (complete) return;
      complete = true;
      if (error) {
        chunks.length = 0;
        cb(error);
      } else {
        const buffer = Buffer.concat(chunks, size);
        chunks.length = 0;
        cb(null, { buffer, size });
      }
    };
    file.stream.on("data", (chunk: Buffer) => {
      if (complete) return;
      if (size + chunk.length > WEBSITE_MEDIA_MAX_RAW_IMAGE_BYTES) {
        finish(new AppError("Each source website image must be at most 15 MiB.", 413));
        return;
      }
      const total = (batchBytes.get(req) ?? 0) + chunk.length;
      batchBytes.set(req, total);
      if (total > WEBSITE_MEDIA_MAX_RAW_BATCH_BYTES) {
        finish(new AppError("Website image batch may contain at most 30 MiB of source files. Split the upload into smaller batches.", 413));
        return;
      }
      size += chunk.length;
      chunks.push(chunk);
    });
    file.stream.on("error", finish);
    file.stream.on("end", () => finish(null));
  },
  _removeFile(_req, file, cb) {
    delete (file as Partial<Express.Multer.File>).buffer;
    cb(null);
  },
};

const upload = multer({
  storage: boundedMemoryStorage,
  // Busboy fires its limit event when size equals fileSize. Reserve one
  // extra streamed byte and enforce the exact inclusive cap above.
  limits: { fileSize: WEBSITE_MEDIA_MAX_RAW_IMAGE_BYTES + 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith("image/")) cb(null, true);
    else cb(new BusinessRuleError("Only image files are allowed"));
  },
});

function websiteImageUpload(middleware: RequestHandler): RequestHandler {
  return (req, res, next) => middleware(req, res, error => {
    batchBytes.delete(req);
    if (error instanceof multer.MulterError) {
      const message = error.code === "LIMIT_FILE_SIZE" ? "Each source website image must be at most 15 MiB."
        : "Invalid website image upload or too many images.";
      next(new AppError(message, error.code === "LIMIT_FILE_SIZE" ? 413 : 400));
    } else next(error);
  });
}

export const uploadAnnouncement = websiteImageUpload(upload.single("image"));
export const uploadGallery = websiteImageUpload(upload.array("photos", 20));
