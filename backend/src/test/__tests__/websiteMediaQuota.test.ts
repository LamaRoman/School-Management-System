import type { Prisma } from "@prisma/client";
import sharp from "sharp";
import express from "express";
import { randomBytes } from "node:crypto";
import request from "supertest";

jest.mock("../../utils/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("../../modules/subscriptions/subscription.service", () => ({
  getSchoolEntitlements: jest.fn(async () => ({ galleryQuotaMb: 1, galleryImageMaxMb: 2, readOnly: false, features: ["WEBSITE"] })),
}));

import {
  assertWebsiteMediaCapacity, MIB, reserveWebsiteMediaCapacity, readWebsiteMediaUsedBytes,
} from "../../modules/communications/websiteMediaQuota";
import { getSchoolEntitlements } from "../../modules/subscriptions/subscription.service";
import { uploadGallery, uploadAnnouncement } from "../../modules/communications/mediaUpload.middleware";
import { prepareGalleryImage, websiteMediaStoredSize, websiteMediaImageMaxMb, WEBSITE_MEDIA_MAX_RAW_IMAGE_BYTES } from "../../modules/upload/upload.service";

describe("website media storage safeguards (no database or storage I/O)", () => {
  it("accepts every valid integer image target and fails closed on out-of-range values", () => {
    for (let mb = 1; mb <= 15; mb++) expect(websiteMediaImageMaxMb(mb)).toBe(mb);
    for (const invalid of [null, undefined, 0, 16, -1, 1.5, "5", Infinity]) {
      expect(websiteMediaImageMaxMb(invalid)).toBe(2);
    }
  });

  it("permits the exact boundary and refuses exhausted or invalid allowances", () => {
    expect(() => assertWebsiteMediaCapacity({ usedBytes: MIB - 10, limitBytes: MIB }, 10)).not.toThrow();
    for (const [usedBytes, limitBytes, request] of [
      [MIB - 10, MIB, 11], [MIB, MIB, 1], [MIB + 1, MIB, 1], [0, 0, 1],
      [0, MIB, -1], [0, MIB, NaN], [Infinity, MIB, 1],
    ]) {
      expect(() => assertWebsiteMediaCapacity({ usedBytes, limitBytes }, request)).toThrow("storage allowance exceeded");
    }
  });

  it("takes the school lock before looking up quota and counting both media tables", async () => {
    const events: string[] = [];
    const mockQuery = jest.fn(async (strings: TemplateStringsArray, ...parameters: unknown[]) => {
      const query = strings.join("?");
      events.push(query);
      if (query.includes("FOR NO KEY UPDATE")) return [{ id: "tenant-a" }];
      expect(query).toContain("FROM gallery_photos WHERE school_id");
      expect(query).toContain("FROM announcements WHERE school_id");
      expect(query).toContain("octet_length");
      expect(parameters.filter(p => p === "tenant-a")).toHaveLength(2);
      return [{ used: BigInt(MIB - 10) }];
    });
    const tx = { $queryRaw: mockQuery } as unknown as Prisma.TransactionClient;
    await expect(reserveWebsiteMediaCapacity(tx, "tenant-a", 10)).resolves.toEqual({ usedBytes: MIB - 10, limitBytes: MIB, imageMaxMb: 2 });
    expect(events[0]).toContain("FOR NO KEY UPDATE");
    expect(getSchoolEntitlements).toHaveBeenCalledWith("tenant-a", tx);
    await expect(reserveWebsiteMediaCapacity(tx, "tenant-a", 11)).rejects.toThrow("storage allowance exceeded");
    await expect(reserveWebsiteMediaCapacity(tx, "tenant-a", 1, [2 * MIB + 1])).rejects.toThrow("current optimized image limit");
    await expect(readWebsiteMediaUsedBytes("tenant-a", tx)).resolves.toBe(MIB - 10);
  });

  it("adapts dimensions for a detailed source while preserving a high-quality 1280px floor", async () => {
    const dimension = 2304;
    const source = await sharp(randomBytes(dimension * dimension * 3), { raw: {
      width: dimension, height: dimension, channels: 3,
    } }).jpeg({ quality: 90 }).toBuffer();
    expect(source.length).toBeGreaterThan(2 * MIB);
    const small = await prepareGalleryImage(source, 2);
    const large = await prepareGalleryImage(source, 15);
    const smallMeta = await sharp(small.buffer).metadata();
    const largeMeta = await sharp(large.buffer).metadata();
    expect(small.buffer.length).toBeLessThanOrEqual(2 * MIB);
    expect(smallMeta.width).toBeGreaterThanOrEqual(1280);
    expect(smallMeta.width).toBeLessThan(largeMeta.width!);
    expect(largeMeta.width).toBe(dimension); // no unnecessary downscaling with the generous limit
  }, 15000);

  it("compresses to WebP, counts the actual base64 fallback bytes and rejects oversized or disguised data", async () => {
    const environment = jest.replaceProperty(process, "env", {
      ...process.env, AWS_S3_BUCKET: "", AWS_S3_REGION: "", AWS_ACCESS_KEY_ID: "", AWS_SECRET_ACCESS_KEY: "",
    });
    try {
      const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: "blue" } }).png().toBuffer();
      const image = await prepareGalleryImage(png);
      expect(image.mimetype).toBe("image/webp");
      expect((await sharp(image.buffer).metadata()).format).toBe("webp");
      expect(websiteMediaStoredSize(image)).toBe(Buffer.byteLength(`data:image/webp;base64,${image.buffer.toString("base64")}`));
      // 2 MiB is the optimized output target, not an input rejection
      // threshold. This lossless source is >2 MiB but easy to optimize.
      const largeSource = await sharp({ create: { width: 1500, height: 1000, channels: 3, background: "blue" } })
        .png({ compressionLevel: 0 }).toBuffer();
      expect(largeSource.length).toBeGreaterThan(2 * MIB);
      expect((await prepareGalleryImage(largeSource, 2)).buffer.length).toBeLessThanOrEqual(2 * MIB);
      expect((await prepareGalleryImage(largeSource, 1)).buffer.length).toBeLessThanOrEqual(MIB);
      expect((await prepareGalleryImage(largeSource, 3)).buffer.length).toBeLessThanOrEqual(3 * MIB);
      expect((await prepareGalleryImage(largeSource, 15)).buffer.length).toBeLessThanOrEqual(15 * MIB);
      await expect(prepareGalleryImage(Buffer.alloc(WEBSITE_MEDIA_MAX_RAW_IMAGE_BYTES + 1))).rejects.toMatchObject({ statusCode: 413 });
      await expect(prepareGalleryImage(Buffer.from("not a decoded image"))).rejects.toThrow("Upload a valid image");
    } finally { environment.restore(); }
  });
});


describe("website upload middleware (local ephemeral HTTP only)", () => {
  const app = express();
  app.post("/gallery", uploadGallery, (req, res) => res.json({ sizes: (req.files as Express.Multer.File[]).map(f => f.buffer.length) }));
  app.post("/announcement", uploadAnnouncement, (req, res) => res.json({ size: req.file!.buffer.length }));
  app.use((error: Error & { statusCode?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error.statusCode ?? 400).json({ error: error.message });
  });

  it("accepts a >2 MiB raw image for later optimization; rejects per-image and aggregate overflow", async () => {
    const original = Buffer.alloc(3 * MIB);
    await request(app).post("/announcement").attach("image", original, "source.png")
      .expect(200, { size: original.length });
    await request(app).post("/announcement").attach("image", Buffer.alloc(15 * MIB), "exact.png")
      .expect(200, { size: 15 * MIB });
    await request(app).post("/gallery").attach("photos", Buffer.alloc(15 * MIB + 1), "too-large.png")
      .expect(413);
    const large = Buffer.alloc(11 * MIB);
    await request(app).post("/gallery")
      .attach("photos", large, "a.png").attach("photos", large, "b.png").attach("photos", large, "c.png")
      .expect(413, { error: "Website image batch may contain at most 30 MiB of source files. Split the upload into smaller batches." });
    // A rejected upload must not poison the next request's counter.
    await request(app).post("/gallery").attach("photos", original, "again.png")
      .expect(200, { sizes: [original.length] });
  });
});
