import { createWithSections } from "../../modules/academics/grades/grade.repository";
import request from "supertest";
import {
  app, fixturePrisma, cleanDatabase, disconnectDatabase, createTestSchool, createTestUser,
  createTestAcademicYear, createTestGrade, loginAs, authHeader,
} from "../helpers";

let schoolId: string;
let admin: string;
let teacher: string;
let yearId: string;
let otherYearId: string;
let firstId: string;

beforeAll(async () => {
  await cleanDatabase();
  const school = await createTestSchool({ code: "GRD" });
  schoolId = school.id;
  yearId = (await createTestAcademicYear(school.id)).id;
  otherYearId = (await createTestAcademicYear(school.id, { yearBS: "2082", isActive: false })).id;
  firstId = (await createTestGrade(yearId, { name: "First", displayOrder: 1 })).id;
  await createTestGrade(otherYearId, { name: "Next", displayOrder: 3 });
  const user = await createTestUser(school.id, "ADMIN");
  const reader = await createTestUser(school.id, "TEACHER");
  admin = authHeader((await loginAs(user.email)).token);
  teacher = authHeader((await loginAs(reader.email)).token);
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("preserves grade responses, ordering, counts and same-school year changes", async () => {
  const input = { name: "Second", displayOrder: 2, academicYearId: yearId };
  const created = await request(app).post("/grades").set("Authorization", admin).send(input).expect(201);
  const grade = created.body.data;
  expect(grade).toMatchObject({ ...input, sections: [{ name: "A" }], _count: { subjects: 0, sections: 1 } });
  expect(grade.sections[0]).not.toHaveProperty("_count");
  await request(app).post("/grades").set("Authorization", admin).send(input).expect(409);

  const list = await request(app).get("/grades").query({ academicYearId: yearId })
    .set("Authorization", teacher).expect(200);
  expect(list.body.data.map(g => g.id)).toEqual([firstId, grade.id]);
  expect(list.body.data[1]).toMatchObject({ _count: grade._count, sections: [{ _count: { students: 0 } }] });

  const path = "/grades/" + grade.id;
  const detail = await request(app).get(path).set("Authorization", teacher).expect(200);
  expect(detail.body.data).toMatchObject({ subjects: [], sections: [{ name: "A", _count: { students: 0 } }] });
  const updated = await request(app).put(path).set("Authorization", admin)
    .send({ academicYearId: otherYearId }).expect(200);
  expect(updated.body.data).toMatchObject({ ...input, academicYearId: otherYearId });
  expect(updated.body.data).not.toHaveProperty("sections");
  await request(app).delete(path).set("Authorization", admin).expect(200, { data: { message: "Grade deleted" } });
  await request(app).get(path).set("Authorization", admin).expect(404, { error: "Grade not found or access denied" });
});

it("requires authentication, admin writes and valid inputs", async () => {
  await request(app).get("/grades").expect(401);
  await request(app).post("/grades").set("Authorization", teacher).send({}).expect(403);
  await request(app).put("/grades/" + firstId).set("Authorization", teacher).send({}).expect(403);
  await request(app).delete("/grades/" + firstId).set("Authorization", teacher).expect(403);
  const invalid = await request(app).put("/grades/" + firstId).set("Authorization", admin)
    .send({ displayOrder: -1 }).expect(400);
  expect(invalid.body).toMatchObject({ error: "Validation Error", details: [{ field: "displayOrder" }] });
});

it("rolls the grade back if its nested sections violate uniqueness", async () => {
  const input = { name: "Rollback", displayOrder: 4, academicYearId: yearId };
  await expect(createWithSections(schoolId, input, ["A", "A"])).rejects.toMatchObject({ code: "P2002" });
  expect(await fixturePrisma.grade.count({ where: input })).toBe(0);
});
