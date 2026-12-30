/**
 * Promotion Integration Tests
 *
 * Covers POST /promotion/promote: cross-school student isolation, within-school
 * grade membership, and all-or-nothing behaviour when a batch is partly invalid.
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

let adminToken: string;
let accountantToken: string;

// School A — the school doing the promoting
let sourceYearId: string;
let targetYearId: string;
let srcGradeId: string;
let srcSectionId: string;
let nextSectionId: string;
let sameSectionId: string;

// A top grade in School A with no next grade in the target year, used to make a
// promotion fail partway through a batch.
let topGradeId: string;
let topSectionId: string;

// School B — an unrelated school whose students must be untouchable
let foreignStudentId: string;
let foreignSectionId: string;

beforeAll(async () => {
  await cleanDatabase();

  const schoolA = await createTestSchool({ name: "Promotion School A", code: "PSA" });
  const sourceYear = await createTestAcademicYear(schoolA.id, { yearBS: "2081" });
  const targetYear = await createTestAcademicYear(schoolA.id, { yearBS: "2082", isActive: false });
  sourceYearId = sourceYear.id;
  targetYearId = targetYear.id;

  const srcGrade = await createTestGrade(sourceYear.id, { name: "Grade I", displayOrder: 1 });
  const srcSection = await createTestSection(srcGrade.id, { name: "A" });
  srcGradeId = srcGrade.id;
  srcSectionId = srcSection.id;

  // Target year mirrors the source: same grade (for retention) + next grade (for promotion)
  const sameGrade = await createTestGrade(targetYear.id, { name: "Grade I", displayOrder: 1 });
  sameSectionId = (await createTestSection(sameGrade.id, { name: "A" })).id;
  const nextGrade = await createTestGrade(targetYear.id, { name: "Grade II", displayOrder: 2 });
  nextSectionId = (await createTestSection(nextGrade.id, { name: "A" })).id;

  // Highest grade — deliberately has no displayOrder+1 counterpart in the target year
  const topGrade = await createTestGrade(sourceYear.id, { name: "Grade X", displayOrder: 10 });
  topGradeId = topGrade.id;
  topSectionId = (await createTestSection(topGrade.id, { name: "A" })).id;

  await createTestUser(schoolA.id, "ADMIN", {
    email: "admin@promotiontest.com",
    password: "Test@123",
  });
  adminToken = (await loginAs("admin@promotiontest.com")).token;
  const accountant = await createTestUser(schoolA.id, "ACCOUNTANT");
  accountantToken = (await loginAs(accountant.email)).token;

  // School B, entirely separate
  const schoolB = await createTestSchool({ name: "Promotion School B", code: "PSB" });
  const foreignYear = await createTestAcademicYear(schoolB.id, { yearBS: "2081" });
  const foreignGrade = await createTestGrade(foreignYear.id, { name: "Grade I", displayOrder: 1 });
  const foreignSection = await createTestSection(foreignGrade.id, { name: "A" });
  foreignSectionId = foreignSection.id;
  foreignStudentId = (await createTestStudent(foreignSection.id, { name: "Foreign Student" })).id;
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

const promote = (body: Record<string, unknown>) =>
  request(app).post("/promotion/promote").set("Authorization", authHeader(adminToken)).send(body);

describe("POST /promotion/promote — student membership", () => {
  it("refuses to graduate a student belonging to another school", async () => {
    await promote({
      sourceYearId,
      targetYearId,
      sourceGradeId: srcGradeId,
      promotions: [{ studentId: foreignStudentId, action: "GRADUATE" }],
    }).expect(400);

    const foreign = await fixturePrisma.student.findUniqueOrThrow({ where: { id: foreignStudentId } });
    expect(foreign.status).toBe("ACTIVE");
    expect(foreign.isActive).toBe(true);
  });

  it("refuses to pull another school's student into one of our sections", async () => {
    await promote({
      sourceYearId,
      targetYearId,
      sourceGradeId: srcGradeId,
      promotions: [{ studentId: foreignStudentId, action: "PROMOTE" }],
    }).expect(400);

    const foreign = await fixturePrisma.student.findUniqueOrThrow({ where: { id: foreignStudentId } });
    expect(foreign.sectionId).toBe(foreignSectionId);
  });

  it("refuses a student from a different grade in the same school", async () => {
    const otherGradeStudent = await createTestStudent(topSectionId, { name: "Wrong Grade" });

    await promote({
      sourceYearId,
      targetYearId,
      sourceGradeId: srcGradeId,
      promotions: [{ studentId: otherGradeStudent.id, action: "PROMOTE" }],
    }).expect(400);

    const after = await fixturePrisma.student.findUniqueOrThrow({ where: { id: otherGradeStudent.id } });
    expect(after.sectionId).toBe(topSectionId);
  });

  it("rejects the whole batch when only one student is foreign", async () => {
    const ours = await createTestStudent(srcSectionId, { name: "Legitimate Student" });

    await promote({
      sourceYearId,
      targetYearId,
      sourceGradeId: srcGradeId,
      promotions: [
        { studentId: ours.id, action: "PROMOTE" },
        { studentId: foreignStudentId, action: "GRADUATE" },
      ],
    }).expect(400);

    const after = await fixturePrisma.student.findUniqueOrThrow({ where: { id: ours.id } });
    expect(after.sectionId).toBe(srcSectionId);
  });
});

describe("POST /promotion/promote — atomicity", () => {
  it("writes nothing when a later entry in the batch cannot be resolved", async () => {
    // Grade X has no next grade in the target year, so the PROMOTE fails. The
    // GRADUATE ahead of it must not survive.
    const toGraduate = await createTestStudent(topSectionId, { name: "Graduating Student" });
    const toPromote = await createTestStudent(topSectionId, { name: "Unpromotable Student" });

    await promote({
      sourceYearId,
      targetYearId,
      sourceGradeId: topGradeId,
      promotions: [
        { studentId: toGraduate.id, action: "GRADUATE" },
        { studentId: toPromote.id, action: "PROMOTE" },
      ],
    }).expect(400);

    const graduated = await fixturePrisma.student.findUniqueOrThrow({ where: { id: toGraduate.id } });
    expect(graduated.status).toBe("ACTIVE");
    expect(graduated.isActive).toBe(true);
  });
});

describe("POST /promotion/promote — happy path", () => {
  it("promotes, retains and graduates students in one batch", async () => {
    const promoteMe = await createTestStudent(srcSectionId, { name: "Promote Me", rollNo: 11 });
    const retainMe = await createTestStudent(srcSectionId, { name: "Retain Me", rollNo: 12 });
    const graduateMe = await createTestStudent(srcSectionId, { name: "Graduate Me", rollNo: 13 });

    const res = await promote({
      sourceYearId,
      targetYearId,
      sourceGradeId: srcGradeId,
      promotions: [
        { studentId: promoteMe.id, action: "PROMOTE" },
        { studentId: retainMe.id, action: "RETAIN" },
        { studentId: graduateMe.id, action: "GRADUATE" },
      ],
    }).expect(200);

    expect(res.body.data).toMatchObject({ promoted: 1, retained: 1, graduated: 1 });

    const promoted = await fixturePrisma.student.findUniqueOrThrow({ where: { id: promoteMe.id } });
    expect(promoted.sectionId).toBe(nextSectionId);
    expect(promoted.status).toBe("ACTIVE");
    expect(promoted.rollNo).toBeNull();

    const retained = await fixturePrisma.student.findUniqueOrThrow({ where: { id: retainMe.id } });
    expect(retained.sectionId).toBe(sameSectionId);
    expect(retained.status).toBe("ACTIVE");

    const graduated = await fixturePrisma.student.findUniqueOrThrow({ where: { id: graduateMe.id } });
    expect(graduated.status).toBe("GRADUATED");
    expect(graduated.isActive).toBe(false);
    expect(await fixturePrisma.consolidatedResult.findUnique({where:{studentId_academicYearId:{studentId:promoteMe.id,academicYearId:sourceYearId}}})).toMatchObject({gradeId:srcGradeId,promoted:true,promotedTo:"Grade II",totalGpa:null,totalPercentage:null});
    expect(await fixturePrisma.consolidatedResult.count({where:{studentId:{in:[retainMe.id,graduateMe.id]}}})).toBe(0);
  });
  it("rejects repeated concurrent promotion and preserves preexisting academic data", async () => {
    const student=await createTestStudent(srcSectionId,{name:"Concurrent Promotion"});
    await fixturePrisma.consolidatedResult.create({data:{studentId:student.id,academicYearId:sourceYearId,gradeId:srcGradeId,totalGpa:3.2,totalPercentage:81,remarks:"Legacy note"}});
    const payload={sourceYearId,targetYearId,sourceGradeId:srcGradeId,promotions:[{studentId:student.id,action:"PROMOTE"}]};
    const results=await Promise.all([promote(payload),promote(payload)]);
    expect(results.filter(r=>r.status===200)).toHaveLength(1);
    expect(results.filter(r=>[400,409].includes(r.status))).toHaveLength(1);
    await promote(payload).expect(400);
    expect(await fixturePrisma.consolidatedResult.findUnique({where:{studentId_academicYearId:{studentId:student.id,academicYearId:sourceYearId}}})).toMatchObject({promoted:true,promotedTo:"Grade II",totalGpa:3.2,totalPercentage:81,remarks:"Legacy note"});
  });
});

it("copies the year structure atomically, including subject settings and active observation categories", async () => {
  const source = await fixturePrisma.academicYear.findUniqueOrThrow({ where: { id: sourceYearId } });
  const target = await createTestAcademicYear(source.schoolId, { yearBS: "2083", isActive: false });
  const term = await fixturePrisma.examType.create({
    data: { academicYearId: sourceYearId, name: "Copy term", isFinal: true, paperSize: "A4" },
  });
  const existingTerm = await fixturePrisma.examType.create({ data: { academicYearId: target.id, name: term.name } });
  const emptyGrade = await createTestGrade(sourceYearId, { name: "No sections", displayOrder: 11 });
  await fixturePrisma.subject.create({
    data: {
      gradeId: srcGradeId, name: "Science", fullTheoryMarks: 75, fullPracticalMarks: 25, creditHour: 3, isOptional: true,
    },
  });
  await fixturePrisma.gradingPolicy.create({
    data: { gradeId: srcGradeId, examTypeId: term.id, weightagePercent: 60 },
  });
  await fixturePrisma.observationCategory.createMany({
    data: [{ gradeId: srcGradeId, name: "Active" }, { gradeId: srcGradeId, name: "Archived", isActive: false }],
  });

  const copy = () => request(app).post("/promotion/copy-structure").set("Authorization", authHeader(adminToken))
    .send({ sourceYearId, targetYearId: target.id });

  await copy().expect(409);
  expect(await fixturePrisma.grade.count({ where: { academicYearId: target.id } })).toBe(0);
  expect(await fixturePrisma.examType.count({ where: { academicYearId: target.id } })).toBe(1);
  await fixturePrisma.examType.delete({ where: { id: existingTerm.id } });

  const results = await Promise.all([copy(), copy()]);
  expect(results.map(result => result.status).sort()).toEqual([200, 400]);
  expect(results.find(result => result.status === 200)?.body.data).toEqual({
    message: "Copied 3 grades, 1 exam types, and grading policies to 2083 B.S.", gradesCreated: 3, examTypesCreated: 1,
  });

  const grades = await fixturePrisma.grade.findMany({
    where: { academicYearId: target.id },
    include: { sections: true, subjects: true, observationCategories: true, gradingPolicies: { include: { examType: true } } },
  });
  expect(grades.find(grade => grade.name === emptyGrade.name)?.sections).toMatchObject([{ name: "A" }]);
  expect(grades.find(grade => grade.name === "Grade I")).toMatchObject({
    sections: [{ name: "A" }],
    subjects: [{ name: "Science", fullTheoryMarks: 75, fullPracticalMarks: 25, creditHour: 3, isOptional: true }],
    observationCategories: [{ name: "Active", isActive: true }],
    gradingPolicies: [{ weightagePercent: 60, examType: { academicYearId: target.id, isFinal: true, paperSize: "A4" } }],
  });
});

it("preserves student listing and transfer response contracts", async () => {
  const auth = authHeader(adminToken);
  const student = await createTestStudent(srcSectionId, { name: "Transfer student", rollNo: 19 });
  await request(app).get("/promotion/students").set("Authorization", auth).expect(400, {
    error: "sourceYearId and gradeId are required",
  });
  const { body } = await request(app).get("/promotion/students").set("Authorization", auth)
    .query({ sourceYearId, gradeId: srcGradeId }).expect(200);
  expect(body.data.grade).toEqual({ id: srcGradeId, name: "Grade I" });
  expect(body.data.students).toContainEqual(expect.objectContaining({
    id: student.id, sectionId: srcSectionId, sectionName: "A", promoted: false, totalPercentage: null, remarks: null,
  }));

  const destination = await createTestSection(srcGradeId, {name:"Another section"});
  await request(app).post("/promotion/transfer").set("Authorization", auth).send({studentId:student.id,newSectionId:destination.id}).expect(403);
  const transferred = await request(app).post("/promotion/transfer").set("Authorization", authHeader(accountantToken))
    .send({ studentId: student.id, newSectionId: destination.id }).expect(200);
  expect(transferred.body.data).toMatchObject({
    student: { id: student.id, rollNo: 19, sectionId: destination.id, section: { grade: { name: "Grade I" } } },
    message: "Transfer student transferred from Grade I Section A to Grade I Section Another section",
  });
});

it("provides free rolls, rejects collisions, and moves only the student who wins a concurrent roll selection", async () => {
  const auth = authHeader(accountantToken);
  const destination = await fixturePrisma.section.create({ data: { name: "QA Transfer", gradeId: srcGradeId } });
  const first = await createTestStudent(srcSectionId, { name: "First transfer", rollNo: 91 });
  const second = await createTestStudent(srcSectionId, { name: "Second transfer", rollNo: 92 });
  await createTestStudent(destination.id, { name: "Existing destination student", rollNo: 91 });
  const newSectionId = destination.id;
  const { body } = await request(app).get("/promotion/transfer-rolls").set("Authorization", auth)
    .query({ studentId: first.id, newSectionId }).expect(200);
  expect(body.data).toMatchObject({ currentRoll: 91, currentRollAvailable: false });
  expect(body.data.availableRolls).not.toContain(91);
  const transfer = (studentId: string, rollNo?: number) => request(app).post("/promotion/transfer").set("Authorization", auth)
    .send({ studentId, newSectionId, rollNo });
  await transfer(first.id).expect(409);
  const nextRoll = body.data.availableRolls[0];
  const results = await Promise.all([transfer(first.id, nextRoll), transfer(second.id, nextRoll)]);
  expect(results.map(result => result.status).sort()).toEqual([200, 409]);
  const changed = await fixturePrisma.student.findMany({ where: { id: { in: [first.id, second.id] } } });
  expect(changed.filter(student => student.sectionId === destination.id).map(student => student.rollNo)).toEqual([nextRoll]);
  expect(changed.filter(student => student.sectionId === srcSectionId)).toHaveLength(1);
});
