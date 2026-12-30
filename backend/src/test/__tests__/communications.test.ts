import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import request from "supertest";
import sharp from "sharp";
import * as subscription from "../../modules/subscriptions/subscription.service";
import { prepareGalleryImage, WEBSITE_MEDIA_MAX_RAW_IMAGE_BYTES } from "../../modules/upload/upload.service";
import { MIB, LEGACY_MEDIA_BYTES } from "../../modules/communications/websiteMediaQuota";
import {
  app, authHeader, cleanDatabase, createTestTeacher, createTestUser, disconnectDatabase, loginAs, fixturePrisma, seedSchoolContext,
} from "../helpers";

const bucket = "disposable-communications-bucket";
let school: Awaited<ReturnType<typeof seedSchoolContext>>;
let other: typeof school;
let admin: string;
let outsideAdmin: string;
let teacher: string;
let image: Buffer;

beforeAll(async () => {
  jest.replaceProperty(process, "env", {
    ...process.env, AWS_S3_BUCKET: bucket, AWS_S3_REGION: "ap-south-1",
    AWS_ACCESS_KEY_ID: "example-key", AWS_SECRET_ACCESS_KEY: "example-secret", PUBLIC_MEDIA_BASE_URL: "https://media-stage.example.test",
  });
  await cleanDatabase();
  school = await seedSchoolContext({ schoolCode: "COMMS" });
  other = await seedSchoolContext({ schoolCode: "NOURL" });
  await fixturePrisma.school.update({ where: { id: school.school.id }, data: { websiteUrl: "https://communications.example.test" } });
  admin = authHeader((await loginAs(school.admin.email)).token);
  outsideAdmin = authHeader((await loginAs(other.admin.email)).token);
  const teacherProfile = await createTestTeacher(school.school.id);
  const teacherUser = await createTestUser(school.school.id, "TEACHER", { teacherId: teacherProfile.id });
  teacher = authHeader((await loginAs(teacherUser.email)).token);
  image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "blue" } }).png().toBuffer();
});

beforeEach(() => {
  jest.spyOn(S3Client.prototype, "send").mockImplementation(async () => ({}));
});

afterEach(() => {
  jest.spyOn(S3Client.prototype, "send").mockRestore();
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
  jest.restoreAllMocks();
});

it("preserves notice audience filtering, author permissions, and the school boundary", async () => {
  const base = { title: "First notice", content: "Term starts on Sunday", publishDate: "2081/01/01" };
  const post = (auth: string, body: object) => request(app).post("/notices").set("Authorization", auth).send(body);
  const { body: { data: draft } } = await post(admin, { ...base, isPublished: false }).expect(201);
  const { body: { data: staffNotice } } = await post(admin, {
    ...base, targetAudience: "TEACHERS", isPinned: true, gradeId: school.grade.id,
  }).expect(201);
  expect(staffNotice).toMatchObject({
    type: "GENERAL", priority: "NORMAL", grade: { id: school.grade.id }, createdBy: { role: "ADMIN" },
  });

  await post(teacher, { ...base, targetAudience: "TEACHERS" })
    .expect(403, { error: "You cannot create notices targeted only at teachers" });
  const { body: { data: own } } = await post(teacher, { ...base, title: "Teacher notice" }).expect(201);
  const items = (await request(app).get("/notices").set("Authorization", teacher).expect(200)).body.data;
  expect(items.map(row => row.id)).toEqual([staffNotice.id, own.id]);
  const all = (await request(app).get("/notices").set("Authorization", admin).expect(200)).body.data;
  expect(all.map(row => row.id)).toContain(draft.id);
  await request(app).get("/notices/" + staffNotice.id).set("Authorization", outsideAdmin).expect(404);
  await request(app).put("/notices/" + staffNotice.id).set("Authorization", teacher).send({ content: "" })
    .expect(403, { error: "You can only edit notices you created" });
  await request(app).put("/notices/" + staffNotice.id).set("Authorization", admin).send({ gradeId: other.grade.id })
    .expect(404, { error: "Grade not found or access denied" });
  const ownPath = "/notices/" + own.id;
  expect((await request(app).put(ownPath).set("Authorization", teacher).send({ title: "Edited" }).expect(200)).body.data.title)
    .toBe("Edited");
  await request(app).delete(ownPath).set("Authorization", teacher).expect(200, { data: { message: "Notice deleted" } });
});

it("preserves gallery upload, ordering, public projection, and removal", async () => {
  await request(app).post("/gallery").set("Authorization", teacher).attach("photos", image, "photo.png").expect(403);

  const { body: { data: uploaded } } = await request(app).post("/gallery").set("Authorization", admin)
    .field("caption", "x".repeat(501)).field("description", "School activity")
    .attach("photos", image, "first.png").attach("photos", image, "second.png").expect(201);
  expect(uploaded).toHaveLength(2);
  expect(uploaded[0]).toMatchObject({ caption: "x".repeat(500), schoolId: school.school.id, storageType: "s3" });
  const path = "/gallery/" + uploaded[0].id;
  await request(app).patch(path).set("Authorization", outsideAdmin).send({ caption: "Outside" }).expect(404);
  await request(app).patch(path).set("Authorization", admin).send({ caption: "First", displayOrder: -1 }).expect(200);

  const byCode = await request(app).get("/public/gallery/comms").expect(200);
  const byId = await request(app).get("/public/gallery/" + school.school.id).expect(200);
  expect(byCode.body).toEqual(byId.body);
  expect(byCode.headers["cache-control"]).toBe("public, max-age=300, s-maxage=900, stale-while-revalidate=3600");
  expect(byCode.body.data[0]).toEqual({
    id: uploaded[0].id, url: `https://media-stage.example.test/public/gallery/${school.school.id}/${uploaded[0].id}/image`, caption: "First", description: "School activity", displayOrder: -1,
  });
  expect(new URL(uploaded[0].url).searchParams.get("X-Amz-Signature")).toBeTruthy();
  const dbPhoto = await fixturePrisma.galleryPhoto.findUniqueOrThrow({ where: { id: uploaded[0].id } });
  expect(new URL(dbPhoto.url).search).toBe("");
  const publicPath = new URL(byCode.body.data[0].url).pathname;
  const redirected = await request(app).get(publicPath).expect(302);
  expect(redirected.headers["cache-control"]).toBe("private, no-store");
  expect(new URL(redirected.headers.location).searchParams.get("X-Amz-Expires")).toBe("120");
  expect(new URL(redirected.headers.location).pathname).toBe(new URL(dbPhoto.url).pathname);
  await request(app).get(publicPath.replace(school.school.id, other.school.id)).expect(404);
  await request(app).delete(path).set("Authorization", admin).expect(200, { data: { message: "Photo deleted" } });
  await request(app).get(publicPath).expect(404);
  expect(jest.mocked(S3Client.prototype.send).mock.calls.map(([command]) => command.constructor)).toEqual([
    PutObjectCommand, PutObjectCommand, DeleteObjectCommand,
  ]);
});

it("rejects a gallery batch with an invalid image before saving any photos", async () => {
  const where = { schoolId: school.school.id };
  const count = await fixturePrisma.galleryPhoto.count({ where });

  await request(app).post("/gallery").set("Authorization", admin)
    .attach("photos", Buffer.from("not an image"), "invalid.txt")
    .expect(400, { error: "Only image files are allowed" });
  await request(app).post("/gallery").set("Authorization", admin)
    .attach("photos", image, "valid.png").attach("photos", Buffer.from("not an image"), "invalid.png")
    .expect(400, { error: "Upload a valid image in a supported format." });

  expect(await fixturePrisma.galleryPhoto.count({ where })).toBe(count);
  expect(S3Client.prototype.send).not.toHaveBeenCalled();
});

it("keeps the current public announcement during a failed upload and serializes activation", async () => {
  const publish = (auth = admin) => request(app).post("/announcements").set("Authorization", auth)
    .attach("image", image, "announcement.png");
  const fetchPublic = (code = "comms") => request(app).get("/public/announcements/" + code);
  const { body: { data: first } } = await publish().expect(201);
  const firstPublic = `https://media-stage.example.test/public/announcements/${school.school.id}/${first.id}/image`;
  const firstPath = new URL(firstPublic).pathname;
  const active = await fetchPublic().expect(200, { data: { id: first.id, imageUrl: firstPublic } });
  expect(new URL(first.imageUrl).searchParams.get("X-Amz-Signature")).toBeTruthy();
  expect(new URL((await fixturePrisma.announcement.findUniqueOrThrow({ where: { id: first.id } })).imageUrl).search).toBe("");
  await request(app).get(firstPath).expect(302);
  expect(active.headers["cache-control"]).toMatch(/s-maxage=900/);
  await publish(outsideAdmin).expect(201);
  await fetchPublic("NOURL").expect(200, { data: null });

  const send = jest.mocked(S3Client.prototype.send);
  send.mockClear();
  await request(app).post("/announcements").set("Authorization", admin)
    .attach("image", image.subarray(0, 54), "incomplete.png")
    .expect(400, { error: "Upload a valid image in a supported format." });
  expect(send).not.toHaveBeenCalled();
  await fetchPublic().expect(200, { data: { id: first.id, imageUrl: firstPublic } });
  expect(await fixturePrisma.announcement.count({ where: { schoolId: school.school.id } })).toBe(1);

  jest.mocked(S3Client.prototype.send).mockImplementationOnce(async () => { throw new Error("Test upload failure"); });
  await publish().expect(500);
  await fetchPublic().expect(200, { data: { id: first.id, imageUrl: firstPublic } });
  expect(await fixturePrisma.announcement.count({ where: { schoolId: school.school.id } })).toBe(1);

  const [second, third] = await Promise.all([publish().expect(201), publish().expect(201)]);
  expect(await fixturePrisma.announcement.count({ where: { schoolId: school.school.id, isActive: true } })).toBe(1);
  expect([second.body.data.id, third.body.data.id]).toContain((await fetchPublic().expect(200)).body.data.id);

  const path = "/announcements/" + first.id;
  await request(app).patch(path).set("Authorization", outsideAdmin).send({ isActive: true }).expect(404);
  await request(app).patch(path).set("Authorization", admin).send({ isActive: "true" }).expect(200);
  await fetchPublic().expect(200, { data: { id: first.id, imageUrl: firstPublic } });
  await request(app).patch(path).set("Authorization", admin).send([]).expect(200);
  await fetchPublic().expect(200, { data: null });
  await request(app).get(firstPath).expect(404);
  await request(app).delete(path).set("Authorization", admin).expect(200, { data: { message: "Announcement deleted" } });
  await fetchPublic().expect(200, { data: null });
});


it("enforces one shared media allowance atomically across simultaneous gallery and announcement requests", async () => {
  const schoolId = school.school.id;
  const original = subscription.getSchoolEntitlements;
  const spy = jest.spyOn(subscription, "getSchoolEntitlements").mockImplementation(async (id, tx) => {
    const entitlement = await original(id, tx);
    return id === schoolId ? { ...entitlement, galleryQuotaMb: 1 } : entitlement;
  });
  // Count all existing photos and announcements. A single legacy media row
  // with a known size fills the shared allowance to exactly one sample image.
  const sampleBytes = (await prepareGalleryImage(image, 2)).buffer.length;
  const { body: { data: prior } } = await request(app).get("/gallery/usage").set("Authorization", admin).expect(200);
  const fillerBytes = MIB - prior.usedBytes - sampleBytes;
  expect(fillerBytes).toBeGreaterThan(0);
  const filler = await fixturePrisma.galleryPhoto.create({ data: {
    schoolId, createdById: school.admin.id, url: "data:image/webp;base64,AAAA",
    storageType: "base64", sizeBytes: fillerBytes,
  } });
  try {
    const [galleryResponse, announcementResponse] = await Promise.all([
      request(app).post("/gallery").set("Authorization", admin).attach("photos", image, "q.png"),
      request(app).post("/announcements").set("Authorization", admin).attach("image", image, "q.png"),
    ]);
    expect([galleryResponse.status, announcementResponse.status].sort()).toEqual([201, 400]);
    const { body: { data: usage } } = await request(app).get("/gallery/usage").set("Authorization", admin).expect(200);
    expect(usage).toEqual({ usedBytes: MIB, limitBytes: MIB, imageMaxMb: 2 });
    await request(app).post("/gallery").set("Authorization", admin)
      .attach("photos", image, "a.png").attach("photos", image, "b.png").expect(400);
    // A different tenant has its own quota and cannot be blocked by this one.
    await request(app).post("/gallery").set("Authorization", outsideAdmin).attach("photos", image, "outside.png").expect(201);
    await request(app).delete("/gallery/" + filler.id).set("Authorization", admin).expect(200);
    await request(app).post("/gallery").set("Authorization", admin).attach("photos", image, "freed.png").expect(201);
  } finally { spy.mockRestore(); }
});

it("rejects oversized website files and releases all unpublished batch reservations on storage failure", async () => {
  const where = { schoolId: school.school.id };
  const { body: { data: before } } = await request(app).get("/gallery/usage").set("Authorization", admin).expect(200);
  const count = await fixturePrisma.galleryPhoto.count({ where });
  const send = jest.mocked(S3Client.prototype.send);
  send.mockClear();
  await request(app).post("/gallery").set("Authorization", admin)
    .attach("photos", Buffer.alloc(WEBSITE_MEDIA_MAX_RAW_IMAGE_BYTES + 1), "oversized.png").expect(413);
  expect(send).not.toHaveBeenCalled();

  send.mockImplementationOnce(async () => ({}));
  send.mockImplementationOnce(async () => { throw new Error("second storage write failed"); });
  await request(app).post("/gallery").set("Authorization", admin)
    .attach("photos", image, "first.png").attach("photos", image, "second.png").expect(500);
  expect(send.mock.calls.map(([command]) => command.constructor)).toEqual([
    PutObjectCommand, PutObjectCommand, DeleteObjectCommand, DeleteObjectCommand,
  ]);
  expect(await fixturePrisma.galleryPhoto.count({ where })).toBe(count);
  expect((await request(app).get("/gallery/usage").set("Authorization", admin).expect(200)).body.data).toEqual(before);
});


it("counts stored legacy data conservatively and includes unpublished reservations without exposing them", async () => {
  const schoolId = school.school.id;
  const before = (await request(app).get("/gallery/usage").set("Authorization", admin).expect(200)).body.data.usedBytes;
  const payload = "data:image/webp;base64,AAAA";
  const legacyRemote = await fixturePrisma.galleryPhoto.create({ data: {
    schoolId, createdById: school.admin.id, url: "https://legacy.invalid/old-photo.webp", storageType: "s3",
  } });
  const legacyBase64 = await fixturePrisma.galleryPhoto.create({ data: {
    schoolId, createdById: school.admin.id, url: payload, storageType: "base64",
  } });
  const reservation = await fixturePrisma.announcement.create({ data: {
    schoolId, createdById: school.admin.id, imageUrl: "", storageType: "base64", isActive: false, sizeBytes: 123,
  } });
  try {
    const after = (await request(app).get("/gallery/usage").set("Authorization", admin).expect(200)).body.data.usedBytes;
    expect(after - before).toBe(LEGACY_MEDIA_BYTES + Buffer.byteLength(payload) + 123);
    const list = (await request(app).get("/announcements").set("Authorization", admin).expect(200)).body.data;
    expect(list.map((row: { id: string }) => row.id)).not.toContain(reservation.id);
  } finally {
    await fixturePrisma.galleryPhoto.deleteMany({ where: { schoolId, id: { in: [legacyRemote.id, legacyBase64.id] } } });
    await fixturePrisma.announcement.delete({ where: { id: reservation.id } });
  }
});

it("retains charged bytes if storage cannot confirm cleanup of a failed upload", async () => {
  const schoolId = school.school.id;
  const where = { schoolId };
  const before = (await request(app).get("/gallery/usage").set("Authorization", admin).expect(200)).body.data.usedBytes;
  const send = jest.mocked(S3Client.prototype.send);
  send.mockImplementationOnce(async () => { throw new Error("uncertain Put acknowledgement"); });
  send.mockImplementationOnce(async () => { throw new Error("storage cleanup unavailable"); });
  await request(app).post("/gallery").set("Authorization", admin)
    .attach("photos", image, "q.png").expect(500);
  const pending = await fixturePrisma.galleryPhoto.findMany({ where: { ...where, url: "" } });
  try {
    expect(pending).toHaveLength(1);
    expect(pending[0].sizeBytes).toBeGreaterThan(0);
    const after = (await request(app).get("/gallery/usage").set("Authorization", admin).expect(200)).body.data.usedBytes;
    expect(after - before).toBe(pending[0].sizeBytes);
    const publicList = (await request(app).get("/public/gallery/comms").expect(200)).body.data;
    expect(publicList.map((row: { id: string }) => row.id)).not.toContain(pending[0].id);
  } finally {
    // The mocked object store has no real objects to reconcile.
    await fixturePrisma.galleryPhoto.deleteMany({ where: { ...where, id: { in: pending.map(row => row.id) } } });
  }
});
