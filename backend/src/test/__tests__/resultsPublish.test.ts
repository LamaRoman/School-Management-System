/** Marks readiness and staff report access. */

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
let classTeacherToken: string;
let otherTeacherToken: string;

let yearId: string;
let gradeId: string;
let sectionId: string;
let otherSectionId: string;
let firstTermId: string;
let finalExamId: string;
let mathsId: string;
let scienceId: string;
let studentId: string;
let classmateId: string;

const setStatus = (body: Record<string, unknown>, path: string, token: string) =>
  request(app).post(`/result-status/${path}`).set("Authorization", authHeader(token)).send(body);

const termReport = (token: string, sid = studentId, eid = firstTermId) =>
  request(app).get(`/reports/term/${sid}/${eid}`).set("Authorization", authHeader(token));

const finalReport = (token: string) =>
  request(app).get(`/reports/final/${studentId}/${yearId}`).set("Authorization", authHeader(token));

async function resetStatuses() {
  await fixturePrisma.examResultStatus.deleteMany({});
}

beforeAll(async () => {
  await cleanDatabase();

  const school = await createTestSchool({ name: "Publish School", code: "PUB" });
  const year = await createTestAcademicYear(school.id, { yearBS: "2081" });
  yearId = year.id;

  const grade = await createTestGrade(year.id, { name: "Grade I", displayOrder: 1 });
  gradeId = grade.id;
  sectionId = (await createTestSection(grade.id, { name: "A" })).id;
  otherSectionId = (await createTestSection(grade.id, { name: "B" })).id;

  studentId = (await createTestStudent(sectionId, { name: "Aarav Sharma", rollNo: 1 })).id;
  classmateId = (await createTestStudent(sectionId, { name: "Bina Rai", rollNo: 2 })).id;

  mathsId = (
    await fixturePrisma.subject.create({
      data: { name: "Maths", gradeId: grade.id, fullTheoryMarks: 100, fullPracticalMarks: 0, displayOrder: 1 },
    })
  ).id;
  scienceId = (
    await fixturePrisma.subject.create({
      data: { name: "Science", gradeId: grade.id, fullTheoryMarks: 100, fullPracticalMarks: 0, displayOrder: 2 },
    })
  ).id;

  firstTermId = (
    await fixturePrisma.examType.create({ data: { name: "First Terminal", academicYearId: year.id, displayOrder: 1 } })
  ).id;
  finalExamId = (
    await fixturePrisma.examType.create({ data: { name: "Final", academicYearId: year.id, displayOrder: 2, isFinal: true } })
  ).id;

  await fixturePrisma.gradingPolicy.createMany({
    data: [
      { examTypeId: firstTermId, gradeId: grade.id, weightagePercent: 50 },
      { examTypeId: finalExamId, gradeId: grade.id, weightagePercent: 50 },
    ],
  });

  // Only Maths entered so far — the half-entered state this feature is about.
  for (const sid of [studentId, classmateId]) {
    for (const examTypeId of [firstTermId, finalExamId]) {
      await fixturePrisma.mark.create({
        data: { studentId: sid, subjectId: mathsId, examTypeId, academicYearId: year.id, theoryMarks: 80 },
      });
    }
  }

  await createTestUser(school.id, "ADMIN", { email: "admin@publish.test", password: "Test@123" });
  adminToken = (await loginAs("admin@publish.test")).token;

  const classTeacher = await fixturePrisma.teacher.create({ data: { name: "Kiran Thapa", schoolId: school.id } });
  await fixturePrisma.teacherAssignment.create({
    data: { teacherId: classTeacher.id, sectionId, isClassTeacher: true },
  });
  await createTestUser(school.id, "TEACHER", {
    email: "class@publish.test",
    password: "Test@123",
    teacherId: classTeacher.id,
  });
  classTeacherToken = (await loginAs("class@publish.test")).token;

  const otherTeacher = await fixturePrisma.teacher.create({ data: { name: "Sita Gurung", schoolId: school.id } });
  await fixturePrisma.teacherAssignment.create({
    data: { teacherId: otherTeacher.id, sectionId: otherSectionId, isClassTeacher: true },
  });
  await createTestUser(school.id, "TEACHER", {
    email: "other@publish.test",
    password: "Test@123",
    teacherId: otherTeacher.id,
  });
  otherTeacherToken = (await loginAs("other@publish.test")).token;


});

afterEach(async () => {
  await resetStatuses();
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

describe("staff report previews", () => {
  it("gives the class teacher the preview as the PDF's own HTML", async () => {
    const res = await request(app)
      .get(`/report-card-previews/term/${studentId}/${firstTermId}`)
      .set("Authorization", authHeader(classTeacherToken))
      .expect(200);
    expect(res.headers["content-type"]).toMatch(/json/);
    expect(res.body.data.html).toContain("Aarav Sharma");
    expect(res.body.data.html).toContain("Credit Hr.");
  });

  it("lets admins and assigned teachers preview draft results", async () => {
    for (const token of [adminToken, classTeacherToken]) {
      const res = await termReport(token).expect(200);
      expect(res.body.data.pending).toBeUndefined();
      expect(res.body.data.subjects.length).toBeGreaterThan(0);
    }
  });

  it("refuses a teacher who is not assigned to the student's section", async () => {
    // otherTeacherToken is class teacher of otherSectionId, not this student's
    // section — S7 scopes teacher report access to assigned sections, so this
    // is a 403 regardless of publish state.
    await termReport(otherTeacherToken).expect(403);
    await request(app).get(`/result-status/section/${sectionId}/${firstTermId}`)
      .set("Authorization", authHeader(otherTeacherToken)).expect(403);
  });

});

it("has no admin publication endpoint", async () => {
  await setStatus({ examTypeId: firstTermId, all: true }, "publish", adminToken).expect(404);
});

it("gives staff the annual report using the grade's weighted terms", async () => {
  const res = await finalReport(adminToken).expect(200);
  expect(res.body.data.subjects).toHaveLength(2);
});

describe("report card preview access", () => {
  it("requires authentication", async () => {
    await request(app).get("/report-card-previews/term/" + studentId + "/" + firstTermId).expect(401);
  });

  it("refuses individual and class previews for a teacher assigned to a different section", async () => {
    const authorization = authHeader(otherTeacherToken);
    await request(app).get("/report-card-previews/term/" + studentId + "/" + firstTermId)
      .set("Authorization", authorization).expect(403);
    await request(app).get("/report-card-previews/class/term/" + sectionId + "/" + firstTermId)
      .set("Authorization", authorization).expect(403);
  });

  it("gives the admin the annual preview", async () => {
    await request(app).get("/report-card-previews/final/" + studentId + "/" + yearId)
      .set("Authorization", authHeader(adminToken)).expect(200);
  });

  it("has retired the PDF generation and download routes", async () => {
    const authorization = authHeader(adminToken);
    await request(app).post("/pdf/link").set("Authorization", authorization).send({}).expect(404);
    for (const path of ["/pdf/dl/retired", "/pdf/term/" + studentId + "/" + firstTermId,
      "/pdf/final/" + studentId + "/" + yearId, "/pdf/class/term/" + sectionId + "/" + firstTermId,
      "/pdf/class/final/" + sectionId + "/" + yearId]) {
      await request(app).get(path).set("Authorization", authorization).expect(404);
    }
  });
});

describe("who may mark a section's results complete (W1a)", () => {
  it("lets the section's class teacher do it", async () => {
    const res = await setStatus({ sectionId, examTypeId: firstTermId }, "ready", classTeacherToken).expect(200);
    expect(res.body.data.status).toBe("READY");
  });

  it("refuses a teacher who is class teacher of a different section", async () => {
    await setStatus({ sectionId, examTypeId: firstTermId }, "ready", otherTeacherToken).expect(403);
  });

  it("lets the class teacher reopen marks from a historical publication", async () => {
    const key = { examTypeId: firstTermId, sectionId };
    await fixturePrisma.examResultStatus.create({ data: { ...key, status: "PUBLISHED" } });
    await setStatus(key, "ready", classTeacherToken).expect(200);
    await setStatus(key, "reopen", classTeacherToken).expect(200);
    const row = await fixturePrisma.examResultStatus.findUniqueOrThrow({ where: { examTypeId_sectionId: key } });
    expect(row.status).toBe("PUBLISHED");
    expect(row.markedReadyAt).toBeNull();
  });
});

describe("the soft gate names what is missing (W1b)", () => {
  it("reports the specific empty cells without blocking", async () => {
    const res = await request(app)
      .get(`/result-status/section/${sectionId}/${firstTermId}`)
      .set("Authorization", authHeader(classTeacherToken))
      .expect(200);

    const { completeness } = res.body.data;
    expect(res.body.data.status).toBe("DRAFT");
    expect(completeness.totalSubjects).toBe(2);
    // Maths entered for both students; Science entered for neither.
    expect(completeness.subjectsComplete).toBe(1);
    expect(completeness.missingCount).toBe(2);

    const science = completeness.bySubject.find((s: { subjectName: string }) => s.subjectName === "Science");
    expect(science.missingStudents.map((s: { name: string }) => s.name).sort()).toEqual([
      "Aarav Sharma",
      "Bina Rai",
    ]);
  });

  it("still lets the teacher proceed, and says how much was missing", async () => {
    const res = await setStatus({ sectionId, examTypeId: firstTermId }, "ready", classTeacherToken).expect(200);
    expect(res.body.data.status).toBe("READY");
    expect(res.body.data.missingCount).toBe(2);
  });

  it("does not count an elective against students who do not take it", async () => {
    const music = await fixturePrisma.subject.create({
      data: { name: "Music", gradeId, fullTheoryMarks: 100, fullPracticalMarks: 0, isOptional: true, displayOrder: 3 },
    });
    await fixturePrisma.studentOptionalSubject.create({ data: { studentId, subjectId: music.id } });

    const res = await request(app)
      .get(`/result-status/section/${sectionId}/${firstTermId}`)
      .set("Authorization", authHeader(classTeacherToken))
      .expect(200);

    const musicRow = res.body.data.completeness.bySubject.find(
      (s: { subjectName: string }) => s.subjectName === "Music"
    );
    // Only the enrolled student is expected to have a mark, not the whole class.
    expect(musicRow.expected).toBe(1);
    expect(musicRow.missingStudents).toHaveLength(1);
    expect(musicRow.missingStudents[0].name).toBe("Aarav Sharma");

    await fixturePrisma.studentOptionalSubject.deleteMany({ where: { subjectId: music.id } });
    await fixturePrisma.subject.delete({ where: { id: music.id } });
  });
});

describe("admin marks readiness overview", () => {
  it("shows every section's state for one exam in a single call", async () => {
    await setStatus({ sectionId, examTypeId: firstTermId }, "ready", classTeacherToken).expect(200);

    const res = await request(app)
      .get(`/result-status/overview?academicYearId=${yearId}&examTypeId=${firstTermId}`)
      .set("Authorization", authHeader(adminToken))
      .expect(200);

    const gradeRow = res.body.data.find((g: { gradeName: string }) => g.gradeName === "Grade I");
    const a = gradeRow.sections.find((s: { sectionName: string }) => s.sectionName === "A");
    const b = gradeRow.sections.find((s: { sectionName: string }) => s.sectionName === "B");

    expect(a.status).toBe("READY");
    expect(a.markedReadyBy).toBe("Kiran Thapa");
    expect(a.entryStarted).toBe(true);
    expect(b.status).toBe("DRAFT");
    expect(b.entryStarted).toBe(false);
  });

  it("checks the section and exam belong to the same academic year", async () => {
    const otherYear = await createTestAcademicYear(
      (await fixturePrisma.school.findFirstOrThrow({ where: { code: "PUB" } })).id,
      { yearBS: "2082", isActive: false }
    );
    const otherGrade = await createTestGrade(otherYear.id, { name: "Grade I", displayOrder: 1 });
    const otherYearSection = await createTestSection(otherGrade.id, { name: "A" });

    await request(app).get(`/result-status/section/${otherYearSection.id}/${firstTermId}`)
      .set("Authorization", authHeader(adminToken)).expect(404);
    await fixturePrisma.academicYear.delete({ where: { id: otherYear.id } });
  });
});

// ─── W3b: section-scoped teacher access ─────────────────────────────────────

describe("grade sheets and observation grading belong to the class teacher (W3b)", () => {
  const gradeSheet = (token: string, sid = sectionId) =>
    request(app)
      .get(`/grade-sheet/term?sectionId=${sid}&examTypeId=${firstTermId}&academicYearId=${yearId}`)
      .set("Authorization", authHeader(token));

  it("lets the section's own class teacher pull its mark sheet", async () => {
    await gradeSheet(classTeacherToken).expect(200);
  });

  it("refuses a teacher who is class teacher of a different section", async () => {
    // Before W3b this was `authorize("ADMIN", "TEACHER")` and nothing else, so
    // any teacher in the building could read any section's marks.
    await gradeSheet(otherTeacherToken).expect(403);
  });

  it("leaves admins able to pull any section — the page moved, not the authority", async () => {
    await gradeSheet(adminToken).expect(200);
  });

  it("refuses observation grading for a section the teacher does not own", async () => {
    const category = await fixturePrisma.observationCategory.create({
      data: { name: "Punctuality", gradeId },
    });

    await request(app)
      .post("/observations/results/bulk")
      .set("Authorization", authHeader(otherTeacherToken))
      .send({
        examTypeId: firstTermId,
        academicYearId: yearId,
        entries: [{ studentId, categoryId: category.id, grade: "A" }],
      })
      .expect(403);

    expect(await fixturePrisma.observationResult.count({ where: { studentId } })).toBe(0);

    // ...and still allows the section's own class teacher.
    await request(app)
      .post("/observations/results/bulk")
      .set("Authorization", authHeader(classTeacherToken))
      .send({
        examTypeId: firstTermId,
        academicYearId: yearId,
        entries: [{ studentId, categoryId: category.id, grade: "A" }],
      })
      .expect(200);

    await fixturePrisma.observationResult.deleteMany({ where: { categoryId: category.id } });
    await fixturePrisma.observationCategory.delete({ where: { id: category.id } });
  });
});
