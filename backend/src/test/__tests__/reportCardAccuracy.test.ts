import request from "supertest";
import {
  app, fixturePrisma, cleanDatabase, disconnectDatabase, seedSchoolContext, createTestStudent, createTestUser,
  authHeader, loginAs,
} from "../helpers";

let ctx: Awaited<ReturnType<typeof seedSchoolContext>>;
let adminToken: string;
let examIds: string[];
let mathsId: string;
let englishId: string;
let optionalId: string;
let nextSectionId: string;

const annual = (studentId = ctx.student.id) =>
  request(app).get(`/reports/final/${studentId}/${ctx.year.id}`).set("Authorization", authHeader(adminToken));

const term = (studentId: string) =>
  request(app).get(`/reports/term/${studentId}/${examIds[0]}`).set("Authorization", authHeader(adminToken));

const gradeSheet = () => request(app).get(
  `/grade-sheet/final?sectionId=${ctx.section.id}&academicYearId=${ctx.year.id}`,
).set("Authorization", authHeader(adminToken));

async function enterMarks(studentId: string) {
  await fixturePrisma.mark.createMany({
    data: examIds.flatMap((examTypeId, index) => [
      { studentId, academicYearId: ctx.year.id, examTypeId, subjectId: mathsId, theoryMarks: [36, 88, 57][index] },
      { studentId, academicYearId: ctx.year.id, examTypeId, subjectId: englishId, theoryMarks: 60, practicalMarks: 20 },
    ]),
  });
}

beforeAll(async () => {
  await cleanDatabase();
  ctx = await seedSchoolContext({ schoolCode: "MATH", yearBS: "2083", gradeName: "Grade 5", sectionName: "A" });
  adminToken = (await loginAs(ctx.admin.email)).token;
  examIds = (await Promise.all(["First Terminal", "Second Terminal", "Final"].map((name, index) =>
    fixturePrisma.examType.create({ data: {
      name, academicYearId: ctx.year.id, displayOrder: index + 1, isFinal: index === 2,
    } }),
  ))).map(({ id }) => id);
  await fixturePrisma.gradingPolicy.createMany({
    data: examIds.map((examTypeId, index) => ({ gradeId: ctx.grade.id, examTypeId, weightagePercent: [30, 30, 40][index] })),
  });
  const subject = (name: string, creditHour: number, fullPracticalMarks: number, isOptional = false) =>
    fixturePrisma.subject.create({ data: {
      name, gradeId: ctx.grade.id, creditHour, fullTheoryMarks: 100 - fullPracticalMarks, fullPracticalMarks, isOptional,
    } });
  [mathsId, englishId, optionalId] = (await Promise.all([
    subject("Maths", 4, 0), subject("English", 3, 25), subject("Elective", 4, 0, true),
  ])).map(({ id }) => id);
  await enterMarks(ctx.student.id);

  const nextYear = await fixturePrisma.academicYear.create({ data: { schoolId: ctx.school.id, yearBS: "2084" } });
  const nextGrade = await fixturePrisma.grade.create({ data: { academicYearId: nextYear.id, name: "Grade 6", displayOrder: ctx.grade.displayOrder + 1 } });
  nextSectionId = (await fixturePrisma.section.create({ data: { gradeId: nextGrade.id, name: "B" } })).id;
});

afterAll(async () => {
  await cleanDatabase();
  await disconnectDatabase();
});

it("uses the same annual grades and credit-weighted GPA on the card and class sheet", async () => {
  const report = (await annual().expect(200)).body.data;
  expect(report.subjects).toHaveLength(2);
  expect(report.subjects).toEqual(expect.arrayContaining([
    expect.objectContaining({ subjectName: "Maths", finalGrade: "B", gradePoint: 2.8 }),
    expect.objectContaining({ subjectName: "English", finalGrade: "A", gradePoint: 3.6 }),
  ]));
  expect(report.overallGpa).toBe(3.14);
  const row = (await gradeSheet().expect(200)).body.data.rows.find(({ studentId }) => studentId === ctx.student.id);
  expect(row.gpa).toBe(report.overallGpa);
  expect(row.subjects).toEqual(expect.arrayContaining([
    expect.objectContaining({ subjectId: mathsId, weightedPercentage: 60, gpa: 2.8 }),
    expect.objectContaining({ subjectId: optionalId, notTaken: true, gpa: null }),
  ]));
});

it("withholds an annual GPA for missing marks, including a required practical component", async () => {
  const partial = await createTestStudent(ctx.section.id, { name: "Incomplete Student" });
  await enterMarks(partial.id);
  const finalEnglish = { studentId: partial.id, subjectId: englishId, examTypeId: examIds[2] };
  await fixturePrisma.mark.updateMany({ where: finalEnglish, data: { practicalMarks: null } });
  const report = (await annual(partial.id).expect(200)).body.data;
  expect(report).toMatchObject({ overallGpa: null, incomplete: true });
  expect(report.subjects).toContainEqual(expect.objectContaining({ subjectName: "English", notEntered: true, finalGrade: "—" }));

  await fixturePrisma.mark.deleteMany({ where: finalEnglish });
  const updated = (await annual(partial.id).expect(200)).body.data;
  expect(updated).toMatchObject({ overallGpa: null, incomplete: true });
  const html = (await request(app).get(`/report-card-previews/final/${partial.id}/${ctx.year.id}`)
    .set("Authorization", authHeader(adminToken)).expect(200)).body.data.html;
  expect(html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")).toMatch(
    /Grade Points Average:?(?: GPA pending until required marks are entered)? —/,
  );
  expect(html).toContain("GPA pending until required marks are entered");
  const row = (await gradeSheet().expect(200)).body.data.rows.find(({ studentId }) => studentId === partial.id);
  expect(row).toMatchObject({ gpa: null, incomplete: true });

  await fixturePrisma.mark.create({ data: { ...finalEnglish, academicYearId: ctx.year.id, theoryMarks: 60, practicalMarks: 20 } });
  const completedHtml = (await request(app).get(`/report-card-previews/final/${partial.id}/${ctx.year.id}`)
    .set("Authorization", authHeader(adminToken)).expect(200)).body.data.html;
  expect(completedHtml.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")).toMatch(/Grade Points Average:? 3\.14/);
  expect(completedHtml).not.toContain("GPA pending until required marks are entered");
});

it("keeps an enrolled but unmarked elective pending and ignores zero-weight exams", async () => {
  const student = await createTestStudent(ctx.section.id, { name: "Elective Student" });
  await enterMarks(student.id);
  await fixturePrisma.studentOptionalSubject.create({ data: { studentId: student.id, subjectId: optionalId } });
  const makeup = await fixturePrisma.examType.create({ data: { academicYearId: ctx.year.id, name: "Makeup" } });
  await fixturePrisma.gradingPolicy.create({ data: { gradeId: ctx.grade.id, examTypeId: makeup.id, weightagePercent: 0 } });
  const report = (await annual(student.id).expect(200)).body.data;
  expect(report).toMatchObject({ overallGpa: null, incomplete: true });
  expect(report.subjects.find(({ subjectName }) => subjectName === "Elective").notEntered).toBe(true);
  expect(report.subjects.find(({ subjectName }) => subjectName === "English").notEntered).toBe(false);
});

it("reprints cards after promotion with the original grade, section, and roll number", async () => {
  const student = await createTestStudent(ctx.section.id, { name: "Promoted Student", rollNo: 19 });
  await enterMarks(student.id);
  await fixturePrisma.studentOptionalSubject.create({ data: { studentId: student.id, subjectId: optionalId } });
  await fixturePrisma.student.update({ where: { id: student.id }, data: { sectionId: nextSectionId, rollNo: 3 } });
  await request(app).put(`/students/${student.id}/optional-subjects`).set("Authorization", authHeader(adminToken))
    .send({ subjectIds: [] }).expect(200);

  const expected = { className: ctx.grade.name, section: ctx.section.name, rollNo: 19 };
  expect((await term(student.id).expect(200)).body.data.student).toMatchObject(expected);
  const report = (await annual(student.id).expect(200)).body.data;
  expect(report.student).toMatchObject(expected);
  expect(report.subjects).toContainEqual(expect.objectContaining({ subjectName: "Elective", notEntered: true }));
  const roster = await request(app).get(`/reports/reprint-students?gradeId=${ctx.grade.id}&sectionId=${ctx.section.id}`)
    .set("Authorization", authHeader(adminToken)).expect(200);
  expect(roster.body.data).toContainEqual({ id: student.id, name: student.name, rollNo: 19 });
});

it("recovers a legacy student's grade without fabricating a section or roll number", async () => {
  const student = await createTestStudent(nextSectionId, { name: "Legacy Student", rollNo: 9 });
  await enterMarks(student.id);
  const expected = { className: ctx.grade.name, section: null, rollNo: null };
  expect((await term(student.id).expect(200)).body.data.student).toMatchObject(expected);
  expect((await annual(student.id).expect(200)).body.data.student).toMatchObject(expected);
  const roster = await request(app).get(`/reports/reprint-students?gradeId=${ctx.grade.id}`)
    .set("Authorization", authHeader(adminToken)).expect(200);
  expect(roster.body.data).toContainEqual({ id: student.id, name: student.name, rollNo: null });
  expect(roster.body.data).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: ctx.student.id })]));

  const namedRoster = await request(app).get(`/reports/reprint-students?gradeId=${ctx.grade.id}&sectionId=${ctx.section.id}`)
    .set("Authorization", authHeader(adminToken)).expect(200);
  expect(namedRoster.body.data).toContainEqual(expect.objectContaining({ id: ctx.student.id }));
  expect(namedRoster.body.data).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: student.id })]));

  const preview = await request(app).get(`/report-card-previews/term/${student.id}/${examIds[0]}?mode=bw`)
    .set("Authorization", authHeader(adminToken)).expect(200).expect("Content-Type", /json/);
  expect(preview.body.data).toEqual({ html: expect.stringContaining(student.name), paperSize: "A5" });
});

// Real report API verifies historical promotion and existing settings, not merely print HTML.
it("records VIII to IX promotion on the old report even after a later transfer, never on term cards", async () => {
  const student=await createTestStudent(ctx.section.id,{name:"Historical VIII",rollNo:31});
  await enterMarks(student.id);
  await fixturePrisma.grade.update({where:{id:ctx.grade.id},data:{name:"VIII"}});
  const next=await fixturePrisma.section.findUniqueOrThrow({where:{id:nextSectionId},include:{grade:true}});
  await fixturePrisma.grade.update({where:{id:next.gradeId},data:{name:"IX"}});
  const before=(await annual(student.id).expect(200)).body.data;
  expect(before.promoted).not.toBe(true);

  const accountant=await createTestUser(ctx.school.id,"ACCOUNTANT");
  const accountantAuth=authHeader((await loginAs(accountant.email)).token);
  await fixturePrisma.academicYear.update({where:{id:ctx.year.id},data:{isActive:false}});
  await fixturePrisma.academicYear.update({where:{id:next.grade.academicYearId},data:{isActive:true}});
  await request(app).post("/admissions/placements/returning").set("Authorization",accountantAuth).send({studentId:student.id,newSectionId:nextSectionId,rollNo:17,feeStartMonth:"Baisakh"}).expect(200);
  const otherSection=await fixturePrisma.section.create({data:{gradeId:next.gradeId,name:"A"}});
  await request(app).post("/admissions/placements/transfer").set("Authorization",accountantAuth).send({studentId:student.id,newSectionId:otherSection.id,rollNo:17}).expect(200);
  await fixturePrisma.academicYear.update({where:{id:next.grade.academicYearId},data:{isActive:false}});
  await fixturePrisma.academicYear.update({where:{id:ctx.year.id},data:{isActive:true}});
  const after=(await annual(student.id).expect(200)).body.data;
  expect(after.student).toMatchObject({className:"VIII",section:"A",rollNo:31});
  expect(after.overallGpa).toEqual(before.overallGpa); expect(after.subjects).toEqual(before.subjects);
  expect(after).toMatchObject({promoted:true,promotedTo:"IX"});
  const preview=()=>request(app).get(`/report-card-previews/final/${student.id}/${ctx.year.id}`).set("Authorization",authHeader(adminToken));
  expect((await preview().expect(200)).body.data.html).toContain("✓ Promoted to Class IX");
  expect((await term(student.id).expect(200)).body.data.promoted).toBeUndefined();
  await request(app).put("/report-card-settings").set("Authorization",authHeader(adminToken)).send({showPromotion:false}).expect(200);
  expect((await annual(student.id).expect(200)).body.data.promoted).toBeUndefined();
  expect((await preview().expect(200)).body.data.html).not.toContain("✓ Promoted to Class IX");
  await request(app).put("/report-card-settings").set("Authorization",authHeader(adminToken)).send({showPromotion:true}).expect(200);
});
it("includes only four active recorded observation grades, not empty or disabled categories", async()=>{
  const student=await createTestStudent(ctx.section.id,{name:"Observation sample"}); await enterMarks(student.id);
  const names=["Participation","Discipline","Punctuality","Teamwork","Empty observation","Disabled observation"];
  const cats=await Promise.all(names.map((name,i)=>fixturePrisma.observationCategory.create({data:{name,gradeId:ctx.grade.id,isActive:i!==5}})));
  const preview=()=>request(app).get(`/report-card-previews/term/${student.id}/${examIds[0]}`).set("Authorization",authHeader(adminToken));
  expect((await preview().expect(200)).body.data.html).not.toContain("General Observation");
  await fixturePrisma.observationResult.createMany({data:[...cats.slice(0,4),cats[5]].map(c=>({studentId:student.id,examTypeId:examIds[0],academicYearId:ctx.year.id,categoryId:c.id,grade:"A"}))});
  const html=(await preview().expect(200)).body.data.html;
  for(const name of names.slice(0,4))expect(html).toContain(name);
  expect(html).not.toContain("Empty observation");expect(html).not.toContain("Disabled observation");
  expect(html.match(/class="rc-observation"/g)).toHaveLength(4);
});
