import request from "supertest";
import {
  app,
  fixturePrisma,
  cleanDatabase,
  disconnectDatabase,
  seedSchoolContext,
  createTestUser,
  createTestSection,
  loginAs,
  authHeader,
} from "../helpers";

let ctx: Awaited<ReturnType<typeof seedSchoolContext>>;
let teacherToken: string;
let adminToken: string;
let otherSectionId: string;
let firstId: string;
let secondId: string;
let finalId: string;

const firstPeriod = { startDate: "2081/01/02", endDate: "2081/01/03" };
const secondPeriod = { startDate: "2081/01/04", endDate: "2081/01/05" };
const finalPeriod = { startDate: "2081/01/06", endDate: "2081/01/06" };

const save = (examTypeId: string, period?: typeof firstPeriod, sectionId = ctx.section.id, token = teacherToken) =>
  request(app)
    .post("/result-status/attendance")
    .set("Authorization", authHeader(token))
    .send({ examTypeId, sectionId, ...period });

const sectionStatus = async (examTypeId: string, sectionId = ctx.section.id, token = teacherToken) =>
  (await request(app)
    .get(`/result-status/section/${sectionId}/${examTypeId}`)
    .set("Authorization", authHeader(token))
    .expect(200)).body.data;

const termAttendance = async (examTypeId: string) =>
  (await request(app)
    .get(`/reports/term/${ctx.student.id}/${examTypeId}`)
    .set("Authorization", authHeader(adminToken))
    .expect(200)).body.data.attendance;

const annualReport = async () =>
  (await request(app)
    .get(`/reports/final/${ctx.student.id}/${ctx.year.id}`)
    .set("Authorization", authHeader(adminToken))
    .expect(200)).body.data;

const annualPreview = async () =>
  (await request(app)
    .get(`/report-card-previews/final/${ctx.student.id}/${ctx.year.id}`)
    .set("Authorization", authHeader(adminToken))
    .expect(200)).body.data.html;

beforeAll(async () => {
  await cleanDatabase();
  ctx = await seedSchoolContext({ schoolCode: "ACS", yearBS: "2081" });
  adminToken = (await loginAs(ctx.admin.email, ctx.adminPassword)).token;
  otherSectionId = (await createTestSection(ctx.grade.id, { name: "B" })).id;
  const teacher = await fixturePrisma.teacher.create({ data: { name: "Class Teacher", schoolId: ctx.school.id } });
  await fixturePrisma.teacherAssignment.create({
    data: { teacherId: teacher.id, sectionId: ctx.section.id, isClassTeacher: true },
  });
  const user = await createTestUser(ctx.school.id, "TEACHER", { email: "attendance@test.school", teacherId: teacher.id });
  teacherToken = (await loginAs(user.email)).token;

  [firstId, secondId, finalId] = (await Promise.all(
    ["First Terminal", "Second Terminal", "Final"].map((name, index) =>
      fixturePrisma.examType.create({ data: { name, academicYearId: ctx.year.id, displayOrder: index + 1, isFinal: index === 2 } })
    ),
  )).map((exam) => exam.id);

  const subject = await fixturePrisma.subject.create({
    data: { name: "English", fullTheoryMarks: 50, creditHour: 4, gradeId: ctx.grade.id },
  });
  for (const examTypeId of [firstId, secondId, finalId]) {
    await fixturePrisma.mark.create({
      data: { studentId: ctx.student.id, subjectId: subject.id, examTypeId, academicYearId: ctx.year.id, theoryMarks: 40 },
    });
    await fixturePrisma.gradingPolicy.create({ data: { examTypeId, gradeId: ctx.grade.id, weightagePercent: examTypeId === finalId ? 50 : 25 } });
  }

  await fixturePrisma.dailyAttendance.createMany({
    data: Array.from({ length: 7 }, (_, index) => ({
      studentId: ctx.student.id,
      academicYearId: ctx.year.id,
      date: `2081/01/0${index + 1}`,
      status: index === 2 ? "ABSENT" : "PRESENT",
    })),
  });
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

beforeEach(async () => {
  await fixturePrisma.examAttendance.deleteMany({ where: { studentId: ctx.student.id } });
  await fixturePrisma.examResultStatus.deleteMany({ where: { sectionId: ctx.section.id } });
  await fixturePrisma.dailyAttendance.updateMany({
    where: { studentId: ctx.student.id, date: firstPeriod.endDate },
    data: { status: "ABSENT" },
  });
});

it("restricts writes to the section's class teacher and validates the date range", async () => {
  await save(firstId, firstPeriod, otherSectionId).expect(403);
  await save(firstId, firstPeriod, ctx.section.id, adminToken).expect(403);
  await save(firstId, { startDate: firstPeriod.endDate, endDate: firstPeriod.startDate }).expect(400);
  await save(firstId, { ...firstPeriod, startDate: "2081/01/00" }).expect(400);
  await save(firstId).expect(400);
});

it("suggests the recorded boundaries for each terminal in order", async () => {
  expect((await sectionStatus(firstId, otherSectionId, adminToken)).suggestedAttendance).toBeNull();
  expect((await sectionStatus(firstId)).suggestedAttendance).toEqual({
    startDate: "2081/01/01", endDate: "2081/01/07",
  });
  expect((await sectionStatus(secondId)).suggestedAttendance).toBeNull();

  await save(firstId, firstPeriod).expect(200);
  expect((await sectionStatus(firstId)).suggestedAttendance).toBeNull();
  expect((await sectionStatus(secondId)).suggestedAttendance).toEqual({
    startDate: "2081/01/04", endDate: "2081/01/07",
  });

  await save(secondId, secondPeriod).expect(200);
  expect((await sectionStatus(finalId)).suggestedAttendance).toEqual({
    startDate: "2081/01/06", endDate: "2081/01/07",
  });
});

it("caps suggestions before a later terminal that already has saved dates", async () => {
  await save(secondId, secondPeriod).expect(200);
  expect((await sectionStatus(firstId)).suggestedAttendance).toEqual({
    startDate: "2081/01/01", endDate: "2081/01/03",
  });
});

it("bounds each suggestion at its grade's last exam date with all six QA dates already recorded", async () => {
  const qa = await seedSchoolContext({ schoolCode: "ATTQA", yearBS: "2083" });
  const admin = (await loginAs(qa.admin.email)).token;
  const teacher = await fixturePrisma.teacher.create({ data: { schoolId: qa.school.id, name: "QA teacher" } });
  await fixturePrisma.teacherAssignment.create({ data: { teacherId: teacher.id, sectionId: qa.section.id, isClassTeacher: true } });
  const user = await createTestUser(qa.school.id, "TEACHER", { teacherId: teacher.id });
  const teacherAuth = authHeader((await loginAs(user.email)).token);
  const subjects = await Promise.all(["English", "Maths"].map(name => fixturePrisma.subject.create({
    data: { gradeId: qa.grade.id, name, fullTheoryMarks: 100 },
  })));
  const periods = [
    { startDate: "2083/02/10", endDate: "2083/02/11" },
    { startDate: "2083/04/10", endDate: "2083/04/11" },
    { startDate: "2083/07/09", endDate: "2083/07/10" },
  ];
  const exams = await Promise.all(periods.map((period, index) => fixturePrisma.examType.create({
    data: {
      academicYearId: qa.year.id, name: ["First Terminal", "Second Terminal", "Final"][index],
      displayOrder: index, isFinal: index === 2,
      examRoutines: { create: [period.startDate, period.endDate].map((examDate, subject) => ({
        gradeId: qa.grade.id, subjectId: subjects[subject].id, examDate,
      })) },
    },
  })));
  const otherGrade = await fixturePrisma.grade.create({ data: { name: "Other Grade", displayOrder: 2, academicYearId: qa.year.id } });
  const otherSubject = await fixturePrisma.subject.create({ data: { name: "English", gradeId: otherGrade.id, fullTheoryMarks: 100 } });
  await fixturePrisma.examRoutine.create({ data: {
    examTypeId: exams[0].id, gradeId: otherGrade.id, subjectId: otherSubject.id, examDate: periods[2].endDate,
  } });
  await fixturePrisma.dailyAttendance.createMany({
    data: periods.flatMap(({ startDate, endDate }) => [startDate, endDate].map(date => ({
      studentId: qa.student.id, academicYearId: qa.year.id, date, status: "PRESENT" as const,
    }))),
  });
  const suggestion = async (examTypeId: string) => (await sectionStatus(examTypeId, qa.section.id, admin)).suggestedAttendance;
  expect(await suggestion(exams[1].id)).toBeNull();
  for (const [index, exam] of exams.entries()) {
    expect(await suggestion(exam.id)).toEqual(periods[index]);
    await request(app).post("/result-status/attendance").set("Authorization", teacherAuth)
      .send({ examTypeId: exam.id, sectionId: qa.section.id, ...periods[index] }).expect(200);
  }
});

it("saves each terminal independently of earlier snapshots and marks readiness", async () => {
  expect(await termAttendance(secondId)).toBeUndefined();
  await save(secondId, secondPeriod).expect(200);
  expect(await termAttendance(secondId)).toEqual({ presentDays: 2, totalDays: 2 });
  await save(firstId, { ...firstPeriod, endDate: secondPeriod.startDate }).expect(409);
  await save(firstId, firstPeriod).expect(200);
  expect(await termAttendance(firstId)).toEqual({ presentDays: 1, totalDays: 2 });

  const state = await request(app)
    .get(`/result-status/section/${ctx.section.id}/${firstId}`)
    .set("Authorization", authHeader(teacherToken))
    .expect(200);
  expect(state.body.data.status).toBe("DRAFT");
  expect(state.body.data.attendance).toMatchObject(firstPeriod);
  await request(app)
    .post("/result-status/ready")
    .set("Authorization", authHeader(teacherToken))
    .send({ sectionId: ctx.section.id, examTypeId: firstId })
    .expect(200);
  expect(await termAttendance(firstId)).toEqual({ presentDays: 1, totalDays: 2 });
  expect(await fixturePrisma.notice.count()).toBe(0);
});

function printedText(html: string) {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

it("uses saved figures for reprints and lets the teacher refresh them without changing later terms", async () => {
  await save(firstId, firstPeriod).expect(200);
  await save(secondId, secondPeriod).expect(200);
  await fixturePrisma.dailyAttendance.updateMany({
    where: { studentId: ctx.student.id, date: firstPeriod.endDate },
    data: { status: "PRESENT" },
  });
  expect(await termAttendance(firstId)).toEqual({ presentDays: 1, totalDays: 2 });
  await save(firstId, { ...firstPeriod, startDate: "2081/01/01" }).expect(409);
  const updated = await save(firstId).expect(200);
  expect(updated.body.data).toMatchObject(firstPeriod);
  expect(await termAttendance(firstId)).toEqual({ presentDays: 2, totalDays: 2 });
  expect(await termAttendance(secondId)).toEqual({ presentDays: 2, totalDays: 2 });

  const res = await request(app)
    .get(`/report-card-previews/term/${ctx.student.id}/${firstId}`)
    .set("Authorization", authHeader(adminToken))
    .expect(200);
  expect(printedText(res.body.data.html)).toMatch(/Attendance:? 2 *\/ *2/);
});

it("shows annual attendance pending until every required terminal is saved", async () => {
  await save(firstId, firstPeriod).expect(200);
  await save(finalId, finalPeriod).expect(200);
  const report = await annualReport();
  expect(report.annualAttendancePending).toBe(true);
  expect(report.attendance).toBeUndefined();
  expect(report.finalTermAttendance).toEqual({ presentDays: 1, totalDays: 1 });
  expect(printedText(await annualPreview())).toMatch(/Annual attendance:? pending/i);
});

it("recalculates term, annual, and printable attendance when a teacher corrects saved dates", async () => {
  const saved = await save(firstId, firstPeriod).expect(200);
  const expectedSavedAt = saved.body.data.savedAt;
  await save(secondId, secondPeriod).expect(200);
  await save(finalId, finalPeriod).expect(200);

  const correct = (startDate: string, endDate: string, token = teacherToken) =>
    request(app).post("/result-status/attendance")
      .set("Authorization", authHeader(token))
      .send({ examTypeId: firstId, sectionId: ctx.section.id, startDate, endDate, expectedSavedAt });

  await correct("2081/01/01", secondPeriod.startDate).expect(409);
  await correct("2081/01/01", firstPeriod.startDate, adminToken).expect(403);
  expect(await termAttendance(firstId)).toEqual({ presentDays: 1, totalDays: 2 });

  const corrected = { startDate: "2081/01/01", endDate: "2081/01/03" };
  await correct(corrected.startDate, corrected.endDate).expect(200);
  expect((await sectionStatus(firstId)).attendance).toMatchObject(corrected);
  expect(await termAttendance(firstId)).toEqual({ presentDays: 2, totalDays: 3 });
  expect(await termAttendance(secondId)).toEqual({ presentDays: 2, totalDays: 2 });
  expect((await annualReport()).attendance).toEqual({ presentDays: 5, totalDays: 6 });
  expect(printedText(await annualPreview())).toMatch(/Annual attendance:? 5 *\/ *6/);

  await correct(firstPeriod.startDate, firstPeriod.endDate).expect(409);
  expect((await sectionStatus(firstId)).attendance).toMatchObject(corrected);
});

it("adds saved term totals and picks up a correction without updating Final", async () => {
  await save(firstId, firstPeriod).expect(200);
  await save(secondId, secondPeriod).expect(200);
  await save(finalId, finalPeriod).expect(200);
  expect(await annualReport()).toMatchObject({
    attendance: { presentDays: 4, totalDays: 5 },
    annualAttendancePending: false,
    finalTermAttendance: { presentDays: 1, totalDays: 1 },
  });

  await fixturePrisma.dailyAttendance.updateMany({
    where: { studentId: ctx.student.id, date: firstPeriod.endDate },
    data: { status: "PRESENT" },
  });
  expect((await annualReport()).attendance).toEqual({ presentDays: 4, totalDays: 5 });
  await save(firstId).expect(200);
  expect((await annualReport()).attendance).toEqual({ presentDays: 5, totalDays: 5 });
  expect(await termAttendance(finalId)).toEqual({ presentDays: 1, totalDays: 1 });

  const both = await annualPreview();
  expect(printedText(both)).toMatch(/Final Terminal attendance:? 1 *\/ *1/);
  expect(printedText(both)).toMatch(/Annual attendance:? 5 *\/ *5/);
  try {
    await request(app)
      .put("/report-card-settings")
      .set("Authorization", authHeader(adminToken))
      .send({ showAnnualAttendance: false })
      .expect(200);
    const finalOnly = await annualPreview();
    expect(printedText(finalOnly)).toMatch(/Final Terminal attendance:? 1 *\/ *1/);
    expect(finalOnly).not.toContain("Annual attendance");
  } finally {
    await fixturePrisma.reportCardSettings.deleteMany({ where: { schoolId: ctx.school.id } });
  }
});

it("uses old attendance snapshots without requiring teachers to assign a date range", async () => {
  await fixturePrisma.examAttendance.create({
    data: {
      examTypeId: firstId, studentId: ctx.student.id,
      presentDays: 40, totalDays: 42, cumulativePresent: 40, cumulativeTotal: 42,
    },
  });
  expect(await termAttendance(firstId)).toEqual({ presentDays: 40, totalDays: 42 });
});
