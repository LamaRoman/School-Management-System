import request from "supertest";
import {
  app, authHeader, cleanDatabase, createTestAcademicYear, createTestGrade, createTestSchool,
  createTestUser, disconnectDatabase, loginAs,
} from "../helpers";

let admin: string;
let gradeId: string;

beforeAll(async () => {
  await cleanDatabase();
  const school = await createTestSchool({ code: "SUB" });
  const year = await createTestAcademicYear(school.id);
  gradeId = (await createTestGrade(year.id)).id;
  const user = await createTestUser(school.id, "ADMIN");
  admin = authHeader((await loginAs(user.email)).token);
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("preserves bulk ordering, defaults and atomic rollback", async () => {
  const postBulk = (subjects: object[]) =>
    request(app).post("/subjects/bulk").set("Authorization", admin).send({ gradeId, subjects });

  await postBulk([]).expect(201, { data: [] });
  const { body } = await postBulk([
    { name: "Math", fullTheoryMarks: 100, displayOrder: 8 },
    { name: "English", fullTheoryMarks: 80, displayOrder: 0 },
    { name: "Science", fullTheoryMarks: 75 },
  ]).expect(201);

  expect(body.data).toMatchObject([
    { name: "Math", gradeId, displayOrder: 8, fullPracticalMarks: 0, creditHour: 4, isOptional: false },
    { name: "English", gradeId, displayOrder: 2 },
    { name: "Science", gradeId, displayOrder: 3 },
  ]);

  await postBulk([
    { name: "Geography", fullTheoryMarks: 100 },
    { name: "Math", fullTheoryMarks: 100 },
  ]).expect(409);

  const list = await request(app).get("/subjects").set("Authorization", admin).query({ gradeId }).expect(200);
  expect(list.body.data.map(subject => subject.name)).toEqual(["English", "Science", "Math"]);
});
