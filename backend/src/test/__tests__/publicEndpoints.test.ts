import sharp from "sharp";
/**
 * Unauthenticated /public/* surface (S5, S6a, S6c, S6e, S8)
 *
 * The data these serve is genuinely low-sensitivity — gallery photos and
 * EVENT/HOLIDAY entries, all intended to be public. The finding was never
 * "this leaks"; it was that **CORS was doing the work a query should do**.
 * `isAllowedPublicOrigin` returns true when there is no `Origin` header, by
 * design, so `curl` reaches these regardless. A suspended school's content kept
 * being served, and the code read as though CORS were preventing that.
 *
 * So the tests here send no Origin at all — the way curl, a server-rendered
 * site, or anyone who knows a school id would.
 */

import request from "supertest";
import {
  app,
  fixturePrisma,
  cleanDatabase,
  disconnectDatabase,
  createTestSchool,
  createTestUser,
  createTestAcademicYear,
  createTestGrade,
  createTestSection,
  createTestStudent,
  loginAs,
  authHeader,
} from "../helpers";

let liveSchoolId: string;
let suspendedSchoolId: string;
let noWebsiteSchoolId: string;
let adminToken: string;
let sectionId: string;

/** Gallery photos and calendar events both require an author. */
async function addPublicContent(schoolId: string, createdById: string) {
  await fixturePrisma.galleryPhoto.create({
    data: {
      schoolId,
      createdById,
      url: "data:image/webp;base64," + (await sharp({ create: { width: 8, height: 8, channels: 3, background: "teal" } }).webp().toBuffer()).toString("base64"),
      storageType: "base64",
      caption: "Sports day",
      displayOrder: 1,
    },
  });
  await fixturePrisma.calendarEvent.create({
    data: { schoolId, createdById, title: "Annual Day", date: "2081/05/05", type: "EVENT" },
  });
}

beforeAll(async () => {
  await cleanDatabase();

  // Active, with a website — the only one that should be served.
  const live = await createTestSchool({ name: "Live School", code: "LIV" });
  liveSchoolId = live.id;
  await fixturePrisma.school.update({
    where: { id: live.id },
    data: { websiteUrl: "https://live.example.test" },
  });
  const liveAdmin = await createTestUser(live.id, "ADMIN", {
    email: "admin@public.test",
    password: "Test@123",
  });
  adminToken = (await loginAs("admin@public.test")).token;
  await addPublicContent(live.id, liveAdmin.id);

  // Suspended, but still has a website and content.
  const suspended = await createTestSchool({ name: "Suspended School", code: "SUS" });
  suspendedSchoolId = suspended.id;
  const suspendedAdmin = await createTestUser(suspended.id, "ADMIN", {
    email: "admin@suspended.test",
    password: "Test@123",
  });
  await addPublicContent(suspended.id, suspendedAdmin.id);
  await fixturePrisma.school.update({
    where: { id: suspended.id },
    data: { websiteUrl: "https://suspended.example.test", isActive: false },
  });

  // Active, but never registered a website.
  const noWebsite = await createTestSchool({ name: "No Website School", code: "NWS" });
  noWebsiteSchoolId = noWebsite.id;
  const noWebsiteAdmin = await createTestUser(noWebsite.id, "ADMIN", {
    email: "admin@nowebsite.test",
    password: "Test@123",
  });
  await addPublicContent(noWebsite.id, noWebsiteAdmin.id);

  // Internal event types must stay private regardless of any of the above.
  await fixturePrisma.calendarEvent.create({
    data: {
      schoolId: live.id,
      createdById: liveAdmin.id,
      title: "Staff meeting",
      date: "2081/05/06",
      type: "MEETING",
    },
  });

  // For S5 / S8, a normal school context.
  const year = await createTestAcademicYear(live.id, { yearBS: "2081" });
  const grade = await createTestGrade(year.id, { name: "Grade I", displayOrder: 1 });
  sectionId = (await createTestSection(grade.id, { name: "A" })).id;
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

describe("S6a — only an active school with a website is served publicly", () => {
  it("serves a live school's gallery and calendar", async () => {
    const gallery = await request(app).get(`/public/gallery/${liveSchoolId}`).expect(200);
    expect(gallery.body.data).toHaveLength(1);

    const calendar = await request(app).get(`/public/calendar/${liveSchoolId}`).expect(200);
    expect(calendar.body.data.map((e: { title: string }) => e.title)).toContain("Annual Day");
  });

  it("never serves an arbitrary external URL or signs it as a published asset", async () => {
    const creator = await fixturePrisma.user.findFirstOrThrow({ where: { schoolId: liveSchoolId, role: "ADMIN" } });
    const bogus = await fixturePrisma.galleryPhoto.create({ data: { schoolId: liveSchoolId, createdById: creator.id,
      url: "https://example.test/a.webp", storageType: "s3", caption: "Invalid legacy reference" } });
    try {
      const list = await request(app).get(`/public/gallery/${liveSchoolId}`).expect(200);
      expect(list.body.data).toHaveLength(1);
      expect(list.text).not.toContain("example.test");
      await request(app).get(`/public/gallery/${liveSchoolId}/${bogus.id}/image`).expect(404);
    } finally { await fixturePrisma.galleryPhoto.delete({ where: { id: bogus.id } }); }
  });

  it("stops serving a suspended school, even though its content still exists", async () => {
    expect((await request(app).get(`/public/gallery/${suspendedSchoolId}`).expect(200)).body.data)
      .toEqual([]);
    expect((await request(app).get(`/public/calendar/${suspendedSchoolId}`).expect(200)).body.data)
      .toEqual([]);

    // The rows are still there — this is a serving decision, not a deletion.
    expect(await fixturePrisma.galleryPhoto.count({ where: { schoolId: suspendedSchoolId } })).toBe(1);
  });

  it("does not serve a school that never registered a website", async () => {
    expect((await request(app).get(`/public/gallery/${noWebsiteSchoolId}`).expect(200)).body.data)
      .toEqual([]);
    expect((await request(app).get(`/public/calendar/${noWebsiteSchoolId}`).expect(200)).body.data)
      .toEqual([]);
  });

  it("keeps internal event types private on a school that IS served", async () => {
    const res = await request(app).get(`/public/calendar/${liveSchoolId}`).expect(200);
    const titles = res.body.data.map((e: { title: string }) => e.title);
    expect(titles).not.toContain("Staff meeting");
  });
});

describe("S6b — public routes accept the school code as an alternative to the raw id", () => {
  it("serves the same gallery whether keyed on the id or the code", async () => {
    const byId = await request(app).get(`/public/gallery/${liveSchoolId}`).expect(200);
    const byCode = await request(app).get(`/public/gallery/LIV`).expect(200);
    expect(byCode.body.data).toEqual(byId.body.data);
    expect(byCode.body.data).toHaveLength(1);
  });

  it("serves the same calendar whether keyed on the id or the code", async () => {
    const byId = await request(app).get(`/public/calendar/${liveSchoolId}`).expect(200);
    const byCode = await request(app).get(`/public/calendar/LIV`).expect(200);
    expect(byCode.body.data).toEqual(byId.body.data);
  });

  it("matches the code case-insensitively", async () => {
    const res = await request(app).get(`/public/gallery/liv`).expect(200);
    expect(res.body.data).toHaveLength(1);
  });

  it("still refuses a suspended school by its code", async () => {
    expect((await request(app).get(`/public/gallery/SUS`).expect(200)).body.data).toEqual([]);
    expect((await request(app).get(`/public/calendar/SUS`).expect(200)).body.data).toEqual([]);
  });

  it("returns nothing for an unknown identifier", async () => {
    expect((await request(app).get(`/public/gallery/ZZZ`).expect(200)).body.data).toEqual([]);
  });
});

describe("S6e — public responses are cacheable", () => {
  it("sets Cache-Control on both endpoints", async () => {
    for (const path of [`/public/gallery/${liveSchoolId}`, `/public/calendar/${liveSchoolId}`]) {
      const res = await request(app).get(path).expect(200);
      expect(res.headers["cache-control"]).toMatch(/public/);
      expect(res.headers["cache-control"]).toMatch(/max-age=\d+/);
    }
  });
});

describe("S5 — exam types are school-scoped in the PDF builders", () => {
  it("refuses because the exam type is not ours, not because no marks turned up", async () => {
    const foreignSchool = await createTestSchool({ name: "Foreign PDF School", code: "FPD" });
    const foreignYear = await createTestAcademicYear(foreignSchool.id, { yearBS: "2081" });
    const foreignExam = await fixturePrisma.examType.create({
      data: { name: "First Terminal", academicYearId: foreignYear.id, displayOrder: 1 },
    });
    const student = await createTestStudent(sectionId, { name: "Local Student", rollNo: 1 });

    const res = await request(app)
      .get(`/report-card-previews/term/${student.id}/${foreignExam.id}`)
      .set("Authorization", authHeader(adminToken));

    expect(res.status).toBe(404);
    // The distinction is the whole finding. Unscoped, this request also 404s —
    // but only incidentally, because the marks query is scoped by student and
    // happens to come back empty ("No marks found for this student and exam").
    // That is the "one refactor away from mattering" the audit describes: change
    // how marks are fetched and the 404 quietly becomes a 200 carrying another
    // school's exam name. Now it is refused at the lookup instead.
    expect(res.body.error).not.toMatch(/no marks found/i);

    await fixturePrisma.student.delete({ where: { id: student.id } });
    await fixturePrisma.academicYear.delete({ where: { id: foreignYear.id } });
    await fixturePrisma.school.delete({ where: { id: foreignSchool.id } });
  });
});

describe("S8 — student photos have a server-side size cap", () => {
  it("rejects a photo far larger than the browser would ever send", async () => {
    const oversized = "data:image/png;base64," + "A".repeat(900_000);

    const res = await request(app)
      .post("/students")
      .set("Authorization", authHeader(adminToken))
      .send({ name: "Oversized Photo", sectionId, photo: oversized });

    expect(res.status).toBe(400);
    expect(await fixturePrisma.student.count({ where: { name: "Oversized Photo" } })).toBe(0);
  });

  it("checks decoded size, image content and preserves the stored photo after rejection", async () => {
    const limit = 300 * 1024;
    const image = sharp({ create: { width: 4, height: 4, channels: 3, background: "blue" } });
    const png = await image.png().toBuffer();
    const padded = (size: number) => "data:image/png;base64," + Buffer.concat([png], size).toString("base64");
    const auth = authHeader(adminToken);
    const created = await request(app).post("/students").set("Authorization", auth)
      .send({ name: "Normal Photo", sectionId, photo: padded(limit - 1) }).expect(201);
    const { id, photo } = created.body.data;
    expect(photo).toBeTruthy();
    for (const invalid of [padded(limit), padded(limit + 1), "data:image/png;base64,AAAA",
      "data:image/jpeg;base64," + png.toString("base64"), "data:image/gif;base64,R0lGODlh"]) {
      await request(app).put("/students/" + id).set("Authorization", auth).send({ photo: invalid }).expect(400);
    }
    expect((await fixturePrisma.student.findUniqueOrThrow({ where: { id } })).photo).toBe(photo);
    const webp = "data:image/webp;base64," + (await image.webp().toBuffer()).toString("base64");
    const optimized = await request(app).put("/students/" + id).set("Authorization", auth).send({ photo: webp }).expect(200);
    expect(optimized.body.data.photo).toBe(webp);
    const unrelated = await request(app).put("/students/" + id).set("Authorization", auth).send({ name: "Renamed Photo" }).expect(200);
    expect(unrelated.body.data.photo).toBe(webp);
    const jpeg = await image.jpeg().toBuffer();
    await request(app).put("/students/" + id).set("Authorization", auth)
      .send({ photo: "data:image/jpeg;base64," + jpeg.toString("base64") }).expect(200);
    await request(app).post("/students/bulk").set("Authorization", auth)
      .send({ sectionId, students: [{ name: "Rejected photo", photo: padded(limit) }] }).expect(400);
    expect(await fixturePrisma.student.count({ where: { name: "Rejected photo" } })).toBe(0);
  });
});
