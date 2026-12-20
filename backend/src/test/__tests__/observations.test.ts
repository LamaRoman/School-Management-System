import request from "supertest";
import { app, authHeader, cleanDatabase, disconnectDatabase, loginAs, fixturePrisma, seedSchoolContext } from "../helpers";

beforeAll(cleanDatabase);
afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("preserves category ordering, atomic creation, and the section and student grade responses", async () => {
  const school = await seedSchoolContext({ schoolCode: "OBS" });
  const auth = authHeader((await loginAs(school.admin.email)).token);
  const term = await fixturePrisma.examType.create({ data: { academicYearId: school.year.id, name: "First Term" } });
  const root = "/observations";
  const studentPath = `${root}/student/${school.student.id}/${term.id}`;
  const get = (path: string) => request(app).get(path).set("Authorization", auth);
  const post = (path: string) => request(app).post(path).set("Authorization", auth);
  const bulkCategories = (categories: object[]) => post(root + "/categories/bulk").send({ gradeId: school.grade.id, categories });
  await get(studentPath).expect(200, { data: null });
  await get(root + "/categories").expect(400, { error: "gradeId is required" });
  await get(root + "/results").expect(400, { error: "sectionId and examTypeId are required" });

  const { body: { data: [effort, conduct] } } = await bulkCategories([
    { name: "Effort", nameNp: "", displayOrder: 5 }, { name: "Conduct" },
  ]).expect(201);
  expect(effort).toMatchObject({ nameNp: null, displayOrder: 5 });
  expect(conduct).toMatchObject({ displayOrder: 1 });
  await bulkCategories([{ name: "Should roll back" }, { name: effort.name }]).expect(409);
  const list = (await get(root + "/categories").query({ gradeId: school.grade.id }).expect(200)).body.data;
  expect(list.map(row => row.id)).toEqual([conduct.id, effort.id]);

  const save = (grade: string) => post(root + "/results/bulk").send({
    examTypeId: term.id, academicYearId: school.year.id,
    entries: [{ studentId: school.student.id, categoryId: effort.id, grade }],
  }).expect(200, { data: { message: "1 observations saved" } });
  await save("A");
  await save("B");
  const sectionResults = (await get(root + "/results").query({ sectionId: school.section.id, examTypeId: term.id }).expect(200)).body.data;
  expect(sectionResults).toEqual({
    categories: list,
    students: [{ id: school.student.id, name: school.student.name, rollNo: school.student.rollNo, grades: { [effort.id]: "B" } }],
  });
  await get(studentPath).expect(200, { data: [
    { categoryName: "Conduct", categoryNameNp: null, grade: "—" },
    { categoryName: "Effort", categoryNameNp: null, grade: "B" },
  ] });

  await request(app).delete(`${root}/categories/${effort.id}`).set("Authorization", auth)
    .expect(200, { data: { message: "Category deactivated" } });
  await get(studentPath).expect(200, { data: [{ categoryName: "Conduct", categoryNameNp: null, grade: "—" }] });
});
