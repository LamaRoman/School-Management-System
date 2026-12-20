import request from "supertest";
import {
  app, fixturePrisma, cleanDatabase, disconnectDatabase, createTestSchool, createTestUser,
  createTestAcademicYear, createTestGrade, createTestSection, createTestStudent, loginAs, authHeader,
} from "../helpers";

let admin: string;
let teacher: string;
let gradeId: string;
let secondGradeId: string;
let foreignGradeId: string;
let foreignSectionId: string;
let firstSectionId: string;

beforeAll(async () => {
  await cleanDatabase();
  const school = await createTestSchool({ code: "SEC" });
  const foreignSchool = await createTestSchool({ code: "SEC2" });
  const year = await createTestAcademicYear(school.id);
  const foreignYear = await createTestAcademicYear(foreignSchool.id);
  gradeId = (await createTestGrade(year.id)).id;
  secondGradeId = (await createTestGrade(year.id, { name: "Second Grade" })).id;
  foreignGradeId = (await createTestGrade(foreignYear.id)).id;
  foreignSectionId = (await createTestSection(foreignGradeId)).id;
  firstSectionId = (await createTestSection(gradeId)).id;
  const adminUser = await createTestUser(school.id, "ADMIN");
  const teacherUser = await createTestUser(school.id, "TEACHER");
  admin = authHeader((await loginAs(adminUser.email)).token);
  teacher = authHeader((await loginAs(teacherUser.email)).token);
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("preserves create, list, detail, update, and delete responses", async () => {
  const created = await request(app).post("/sections").set("Authorization", admin)
    .send({ name: "B", gradeId }).expect(201);
  const section = created.body.data;
  expect(section).toMatchObject({ name: "B", gradeId });
  expect(section).not.toHaveProperty("grade");
  await request(app).post("/sections").set("Authorization", admin)
    .send({ name: "B", gradeId }).expect(409);

  const laterStudent = await createTestStudent(section.id, { rollNo: 5 });
  const earlierStudent = await createTestStudent(section.id, { rollNo: 2 });
  const inactiveStudent = await createTestStudent(section.id, { rollNo: 1 });
  await fixturePrisma.student.update({ where: { id: inactiveStudent.id }, data: { isActive: false } });

  const list = await request(app).get("/sections").query({ gradeId }).set("Authorization", teacher).expect(200);
  expect(list.body.data.map(row => row.id)).toEqual([firstSectionId, section.id]);
  expect(list.body.data[1]).toMatchObject({ grade: { name: expect.any(String) }, _count: { students: 3 } });

  const path = "/sections/" + section.id;
  const detail = await request(app).get(path).set("Authorization", teacher).expect(200);
  expect(detail.body.data.grade.id).toBe(gradeId);
  expect(detail.body.data.students.map(student => student.id)).toEqual([earlierStudent.id, laterStudent.id]);

  const moved = await request(app).put(path).set("Authorization", admin)
    .send({ name: "Moved", gradeId: secondGradeId }).expect(200);
  expect(moved.body.data).toMatchObject({ id: section.id, name: "Moved", gradeId: secondGradeId });

  // Move back so deletion leaves the original section in place.
  await request(app).put(path).set("Authorization", admin).send({ gradeId }).expect(200);
  await fixturePrisma.student.deleteMany({ where: { sectionId: section.id } });
  await request(app).delete(path).set("Authorization", admin).expect(200, { data: { message: "Section deleted" } });
});

it("preserves the last-section rule and its error response", async () => {
  await request(app).delete("/sections/" + firstSectionId).set("Authorization", admin).expect(400, {
    error: "Cannot delete the last section. Every grade must have at least one section.",
  });
  expect(await fixturePrisma.section.count({ where: { id: firstSectionId } })).toBe(1);
});

it("preserves authentication, validation, and school boundaries", async () => {
  await request(app).get("/sections").expect(401);
  await request(app).post("/sections").set("Authorization", teacher).send({ name: "B", gradeId }).expect(403);
  const ownPath = "/sections/" + firstSectionId;
  await request(app).put(ownPath).set("Authorization", teacher).send({ name: "B" }).expect(403);
  await request(app).delete(ownPath).set("Authorization", teacher).expect(403);
  const invalid = await request(app).put(ownPath).set("Authorization", admin).send({ name: "" }).expect(400);
  expect(invalid.body).toMatchObject({ error: "Validation Error", details: [{ field: "name" }] });

  const unfiltered = await request(app).get("/sections").query({ gradeId: "" }).set("Authorization", teacher).expect(200);
  expect(unfiltered.body.data.map(row => row.id)).toEqual([firstSectionId]);
  await request(app).get("/sections").query({ gradeId: foreignGradeId }).set("Authorization", teacher).expect(404);
  await request(app).post("/sections").set("Authorization", admin)
    .send({ name: "B", gradeId: foreignGradeId }).expect(404);
  const foreignPath = "/sections/" + foreignSectionId;
  const error = { error: "Section not found or access denied" };
  await request(app).get(foreignPath).set("Authorization", teacher).expect(404, error);
  await request(app).put(foreignPath).set("Authorization", admin).send({ name: "" }).expect(404, error);
  await request(app).delete(foreignPath).set("Authorization", admin).expect(404, error);
});
