import request from "supertest";
import {
  app, authHeader, cleanDatabase, createTestGrade, createTestSection, disconnectDatabase, loginAs,
  fixturePrisma, seedSchoolContext,
} from "../helpers";

let context: Awaited<ReturnType<typeof seedSchoolContext>>;
let auth: string;

beforeAll(async () => {
  await cleanDatabase();
  context = await seedSchoolContext({ schoolCode: "ADM", adminEmail: "admin@admissions.test" });
  auth = authHeader((await loginAs("admin@admissions.test")).token);
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

function post(path: string) {
  return request(app).post(path).set("Authorization", auth);
}

async function apply(studentName: string) {
  const { body } = await post("/admissions").send({
    studentName, academicYearId: context.year.id, applyingForGradeId: context.grade.id,
    appliedDate: "2081/01/05", remarks: "Application remarks",
  }).expect(201);
  return "/admissions/" + body.data.id;
}

it("preserves review messages, remarks and the distinct approval and rejection responses", async () => {
  const approved = await apply("Approved applicant");
  const rejected = await apply("Rejected applicant");
  const review = { reviewedDate: "2081/01/06" };
  const approval = await post(approved + "/approve").send(review).expect(200);
  expect(approval.body.data).toMatchObject({
    status: "APPROVED", remarks: "Application remarks", reviewedBy: { email: "admin@admissions.test" },
    applyingForGrade: { id: context.grade.id },
  });
  const rejection = await post(rejected + "/reject").send({ ...review, remarks: "Updated remarks" }).expect(200);
  expect(rejection.body.data).toMatchObject({ status: "REJECTED", remarks: "Updated remarks" });
  expect(rejection.body.data).not.toHaveProperty("reviewedBy");
  expect(rejection.body.data).not.toHaveProperty("applyingForGrade");
  await post(rejected + "/approve").send(review).expect(400, { error: "Cannot approve — current status is REJECTED" });
});

it("rolls back the enrollment claim when the section belongs to another grade", async () => {
  const studentName = "Enrollment rollback applicant";
  const path = await apply(studentName);
  await post(path + "/approve").send({ reviewedDate: "2081/01/06" }).expect(200);
  const otherGrade = await createTestGrade(context.year.id, { name: "Other Grade" });
  const otherSection = await createTestSection(otherGrade.id);
  await post(path + "/enroll").send({ sectionId: otherSection.id }).expect(400, {
    error: "Section does not belong to the applying grade and academic year",
  });
  const { body } = await request(app).get(path).set("Authorization", auth).expect(200);
  expect(body.data.status).toBe("APPROVED");
  expect(await fixturePrisma.student.count({ where: { name: studentName } })).toBe(0);
  await post(path + "/enroll").send({ sectionId: context.section.id, feeStartMonth: "Ashadh" }).expect(200);
});
