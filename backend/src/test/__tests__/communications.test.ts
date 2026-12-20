import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import request from "supertest";
import sharp from "sharp";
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
    AWS_ACCESS_KEY_ID: "example-key", AWS_SECRET_ACCESS_KEY: "example-secret",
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
    id: uploaded[0].id, url: uploaded[0].url, caption: "First", description: "School activity", displayOrder: -1,
  });
  await request(app).delete(path).set("Authorization", admin).expect(200, { data: { message: "Photo deleted" } });
  expect(jest.mocked(S3Client.prototype.send).mock.calls.map(([command]) => command.constructor)).toEqual([
    PutObjectCommand, PutObjectCommand, DeleteObjectCommand,
  ]);
});

it("keeps the current public announcement during a failed upload and serializes activation", async () => {
  const publish = (auth = admin) => request(app).post("/announcements").set("Authorization", auth)
    .attach("image", image, "announcement.png");
  const fetchPublic = (code = "comms") => request(app).get("/public/announcements/" + code);
  const { body: { data: first } } = await publish().expect(201);
  const active = await fetchPublic().expect(200, { data: { id: first.id, imageUrl: first.imageUrl } });
  expect(active.headers["cache-control"]).toMatch(/s-maxage=900/);
  await publish(outsideAdmin).expect(201);
  await fetchPublic("NOURL").expect(200, { data: null });

  jest.mocked(S3Client.prototype.send).mockImplementationOnce(async () => { throw new Error("Test upload failure"); });
  await publish().expect(500);
  await fetchPublic().expect(200, { data: { id: first.id, imageUrl: first.imageUrl } });
  expect(await fixturePrisma.announcement.count({ where: { schoolId: school.school.id } })).toBe(1);

  const [second, third] = await Promise.all([publish().expect(201), publish().expect(201)]);
  expect(await fixturePrisma.announcement.count({ where: { schoolId: school.school.id, isActive: true } })).toBe(1);
  expect([second.body.data.id, third.body.data.id]).toContain((await fetchPublic().expect(200)).body.data.id);

  const path = "/announcements/" + first.id;
  await request(app).patch(path).set("Authorization", outsideAdmin).send({ isActive: true }).expect(404);
  await request(app).patch(path).set("Authorization", admin).send({ isActive: "true" }).expect(200);
  await fetchPublic().expect(200, { data: { id: first.id, imageUrl: first.imageUrl } });
  await request(app).patch(path).set("Authorization", admin).send([]).expect(200);
  await fetchPublic().expect(200, { data: null });
  await request(app).delete(path).set("Authorization", admin).expect(200, { data: { message: "Announcement deleted" } });
  await fetchPublic().expect(200, { data: null });
});
