import request from "supertest";
import {
  app, authHeader, cleanDatabase, createTestGrade, createTestSection, createTestStudent,
  createTestTeacher, createTestUser, disconnectDatabase, fixturePrisma, loginAs, seedSchoolContext,
} from "../helpers";

const endpoint = "/teacher-assignments/class-with-subjects";
let ctx: Awaited<ReturnType<typeof seedSchoolContext>>;
let foreign: typeof ctx;
let admin: string, teacherAuth: string, accountantAuth: string;
let teacherId: string, otherTeacherId: string, english: string, math: string, science: string, otherGradeSubject: string, foreignSubject: string, foreignTeacher: string, examTypeId: string;
let counter = 0;
const newSection = () => createTestSection(ctx.grade.id, { name: `Combined-${++counter}` });
const makeSubject = async (gradeId: string, name: string) => (await fixturePrisma.subject.create({data:{gradeId,name,fullTheoryMarks:100,fullPracticalMarks:0}})).id;
const body = (sectionId: string, extras: Record<string, unknown> = {}) => ({teacherId,sectionId,isClassTeacher:true,subjectIds:[english,math],...extras});
const post = (sectionId: string, extras: Record<string, unknown> = {}, token = admin) => request(app).post(endpoint).set("Authorization",token).send(body(sectionId,extras));
const rows = (sectionId: string) => fixturePrisma.teacherAssignment.findMany({where:{sectionId}});

beforeAll(async () => {
  await cleanDatabase();
  ctx = await seedSchoolContext({ schoolCode:"COMB", yearBS:"2083", gradeName:"Grade V" });
  foreign = await seedSchoolContext({ schoolCode:"COMF", yearBS:"2083", gradeName:"Grade V" });
  teacherId = (await createTestTeacher(ctx.school.id)).id;
  otherTeacherId = (await createTestTeacher(ctx.school.id)).id;
  foreignTeacher = (await createTestTeacher(foreign.school.id)).id;
  const user = await createTestUser(ctx.school.id,"TEACHER",{teacherId});
  const accountant = await createTestUser(ctx.school.id,"ACCOUNTANT");
  admin=authHeader((await loginAs(ctx.admin.email)).token);
  teacherAuth=authHeader((await loginAs(user.email)).token);
  accountantAuth=authHeader((await loginAs(accountant.email)).token);
  english=await makeSubject(ctx.grade.id,"English");
  math=await makeSubject(ctx.grade.id,"Math");
  science=await makeSubject(ctx.grade.id,"Science");
  const otherGrade=await createTestGrade(ctx.year.id,{name:"Grade VI",displayOrder:6});
  otherGradeSubject=await makeSubject(otherGrade.id,"Other grade English");
  foreignSubject=await makeSubject(foreign.grade.id,"Foreign English");
  examTypeId=(await fixturePrisma.examType.create({data:{name:"First Terminal",academicYearId:ctx.year.id}})).id;
});
afterAll(async()=>{await cleanDatabase();await disconnectDatabase();});

it("creates a class role plus only the selected subject roles, with actual attendance and marks access",async()=>{
  const section=await newSection(); const student=await createTestStudent(section.id);
  const response=await post(section.id).expect(201);
  expect(response.body.data).toMatchObject({teacherId,sectionId:section.id,isClassTeacher:true,subjectId:null});
  const saved=await rows(section.id);
  expect(saved).toHaveLength(3);
  expect(saved.filter(x=>x.isClassTeacher)).toHaveLength(1);
  expect(saved.filter(x=>!x.isClassTeacher).map(x=>x.subjectId).sort()).toEqual([english,math].sort());
  const mine=(await request(app).get("/teacher-assignments/my").set("Authorization",teacherAuth).expect(200)).body.data;
  expect(mine.classTeacherSections.map((x:any)=>x.sectionId)).toContain(section.id);
  expect(mine.subjectAssignments.filter((x:any)=>x.sectionId===section.id).map((x:any)=>x.subjectId).sort()).toEqual([english,math].sort());
  await request(app).post("/daily-attendance/bulk").set("Authorization",teacherAuth).send({sectionId:section.id,date:"2083/08/24",academicYearId:ctx.year.id,records:[{studentId:student.id,status:"PRESENT"}]}).expect(200);
  const marks=(subjectId:string,studentId=student.id)=>request(app).post("/marks/bulk").set("Authorization",teacherAuth).send({subjectId,examTypeId,academicYearId:ctx.year.id,marks:[{studentId,theoryMarks:80}]});
  await marks(english).expect(200); await marks(math).expect(200); await marks(science).expect(403); await marks(english,ctx.student.id).expect(403);
});

it("keeps a class-only assignment subject-free and preserves the old single-subject endpoint",async()=>{
  const section=await newSection();
  await request(app).post("/teacher-assignments").set("Authorization",admin).send({teacherId,sectionId:section.id,isClassTeacher:true}).expect(201);
  expect(await rows(section.id)).toMatchObject([{subjectId:null,isClassTeacher:true}]);
  await request(app).post("/teacher-assignments").set("Authorization",admin).send({teacherId,sectionId:section.id,subjectId:math}).expect(201);
  expect(await rows(section.id)).toHaveLength(2);
});

it("rejects unauthorized roles and anonymous requests without creating any rows",async()=>{
  const section=await newSection();
  await request(app).post(endpoint).send(body(section.id)).expect(401);
  await post(section.id,{},teacherAuth).expect(403); await post(section.id,{},accountantAuth).expect(403);
  expect(await rows(section.id)).toEqual([]);
});

it("rejects a mixed valid and out-of-grade or foreign subject atomically",async()=>{
  const section=await newSection();
  await post(section.id,{subjectIds:[english,otherGradeSubject]}).expect(404);
  await post(section.id,{subjectIds:[math,foreignSubject]}).expect(404);
  expect(await rows(section.id)).toEqual([]);
});

it("rejects foreign schools' teacher or section",async()=>{
  const section=await newSection();
  await post(section.id,{teacherId:foreignTeacher}).expect(404);
  await post(foreign.section.id,{subjectIds:[foreignSubject]}).expect(404);
  expect(await rows(section.id)).toEqual([]);expect(await rows(foreign.section.id)).toEqual([]);
});

it("rejects ambiguous, duplicate and empty combined assignments",async()=>{
  const section=await newSection();
  await post(section.id,{subjectIds:[english,english]}).expect(400);
  await post(section.id,{subjectIds:[]}).expect(400);
  await post(section.id,{isClassTeacher:false}).expect(400);
  await post(section.id,{subjectId:science}).expect(400);
  expect(await rows(section.id)).toEqual([]);
});

it("rejects pre-existing class or subject grants without creating any other grants",async()=>{
  const section=await newSection();
  await fixturePrisma.teacherAssignment.create({data:{teacherId,sectionId:section.id,subjectId:english}});
  await post(section.id).expect(400);expect(await rows(section.id)).toMatchObject([{subjectId:english,isClassTeacher:false}]);
  await fixturePrisma.teacherAssignment.create({data:{teacherId:otherTeacherId,sectionId:section.id,isClassTeacher:true}});
  await post(section.id,{subjectIds:[math]}).expect(400);expect(await rows(section.id)).toHaveLength(2);
});

it("handles concurrent combined assignments without leaving grants for the losing request",async()=>{
  const section=await newSection();
  const results=await Promise.all([post(section.id),post(section.id,{teacherId:otherTeacherId,subjectIds:[science]})]);
  expect(results.map(x=>x.status).sort()).toEqual([201,400]);
  const saved=await rows(section.id); const winning=saved.find(x=>x.isClassTeacher)!;
  expect(saved.every(x=>x.teacherId===winning.teacherId)).toBe(true);
  expect(saved.filter(x=>!x.isClassTeacher).map(x=>x.subjectId).sort()).toEqual(winning.teacherId===teacherId?[english,math].sort():[science]);
});

it("applies the same temporary expiry to every explicit grant and excludes expired grants",async()=>{
 const section=await newSection(); const expiresAt=new Date(Date.now()+60_000);
 await post(section.id,{isTemporary:true,expiresAt:expiresAt.toISOString()}).expect(201);
 const saved=await rows(section.id);expect(saved).toHaveLength(3);expect(saved.every(x=>x.isTemporary&&x.expiresAt?.getTime()===expiresAt.getTime())).toBe(true);
 await fixturePrisma.teacherAssignment.updateMany({where:{sectionId:section.id},data:{expiresAt:new Date(Date.now()-1000)}});
 const mine=(await request(app).get("/teacher-assignments/my").set("Authorization",teacherAuth).expect(200)).body.data;
 expect(mine.classTeacherSections.map((x:any)=>x.sectionId)).not.toContain(section.id);
 expect(mine.subjectAssignments.map((x:any)=>x.sectionId)).not.toContain(section.id);
});

const subjectEndpoint = "/teacher-assignments/subjects";
const subjectBody = (sectionId:string, extras:Record<string,unknown>={}) => ({teacherId,sectionId,isClassTeacher:false,subjectIds:[english,math],...extras});
const subjectPost = (sectionId:string, extras:Record<string,unknown>={}, token=admin) => request(app).post(subjectEndpoint).set("Authorization",token).send(subjectBody(sectionId,extras));

it("subject bulk creates only explicit subject roles, never class attendance or unassigned marks access",async()=>{
  const section=await newSection();const student=await createTestStudent(section.id);
  const response=await subjectPost(section.id).expect(201);
  expect(response.body.data).toHaveLength(2);
  const saved=await rows(section.id);
  expect(saved).toHaveLength(2);expect(saved.every(x=>!x.isClassTeacher)).toBe(true);
  expect(saved.map(x=>x.subjectId).sort()).toEqual([english,math].sort());
  const mine=(await request(app).get("/teacher-assignments/my").set("Authorization",teacherAuth).expect(200)).body.data;
  expect(mine.classTeacherSections.map((x:any)=>x.sectionId)).not.toContain(section.id);
  expect(mine.subjectAssignments.filter((x:any)=>x.sectionId===section.id).map((x:any)=>x.subjectId).sort()).toEqual([english,math].sort());
  await request(app).post("/daily-attendance/bulk").set("Authorization",teacherAuth).send({sectionId:section.id,date:"2083/08/24",academicYearId:ctx.year.id,records:[{studentId:student.id,status:"PRESENT"}]}).expect(403);
  const marks=(subjectId:string,studentId=student.id)=>request(app).post("/marks/bulk").set("Authorization",teacherAuth).send({subjectId,examTypeId,academicYearId:ctx.year.id,marks:[{studentId,theoryMarks:80}]});
  await marks(english).expect(200);await marks(math).expect(200);await marks(science).expect(403);await marks(english,ctx.student.id).expect(403);
});
it("subject bulk rejects anonymous, teacher, accountant, and foreign tenants",async()=>{
 const section=await newSection();
 await request(app).post(subjectEndpoint).send(subjectBody(section.id)).expect(401);
 await subjectPost(section.id,{},teacherAuth).expect(403);await subjectPost(section.id,{},accountantAuth).expect(403);
 await subjectPost(section.id,{teacherId:foreignTeacher}).expect(404);
 await subjectPost(foreign.section.id,{subjectIds:[foreignSubject]}).expect(404);
 expect(await rows(section.id)).toEqual([]);expect(await rows(foreign.section.id)).toEqual([]);
});
it("subject bulk refuses class escalation, unselected subjects, ambiguous or duplicate selections",async()=>{
 const section=await newSection();
 for (const invalid of [{isClassTeacher:true},{isClassTeacher:null},{subjectIds:[]},{subjectIds:[english,english]},{subjectId:science},{classTeacher:true}]) await subjectPost(section.id,invalid).expect(400);
 await subjectPost(section.id,{subjectIds:[english,otherGradeSubject]}).expect(404);
 await subjectPost(section.id,{subjectIds:[english,foreignSubject]}).expect(404);
 expect(await rows(section.id)).toEqual([]);
});
it("subject bulk is atomic for pre-existing or concurrent grants",async()=>{
 const section=await newSection();
 await subjectPost(section.id,{subjectIds:[english]}).expect(201);
 await subjectPost(section.id).expect(400);
 expect(await rows(section.id)).toMatchObject([{subjectId:english,isClassTeacher:false}]);
 const another=await newSection();
 const results=await Promise.all([subjectPost(another.id),subjectPost(another.id,{subjectIds:[math,science]})]);
 expect(results.map(r=>r.status).sort()).toEqual([201,400]);
 const saved=await rows(another.id);expect(saved).toHaveLength(2);expect(saved.every(x=>!x.isClassTeacher)).toBe(true);
 expect(saved.map(x=>x.subjectId).sort()).toEqual((results[0].status===201?[english,math]:[math,science]).sort());
});
it("subject bulk uses one expiry and expired grants confer no subject access",async()=>{
 const section=await newSection(); const expiresAt=new Date(Date.now()+60_000);
 await subjectPost(section.id,{isTemporary:true,expiresAt:expiresAt.toISOString()}).expect(201);
 const saved=await rows(section.id);expect(saved).toHaveLength(2);expect(saved.every(x=>!x.isClassTeacher&&x.isTemporary&&x.expiresAt?.getTime()===expiresAt.getTime())).toBe(true);
 await fixturePrisma.teacherAssignment.updateMany({where:{sectionId:section.id},data:{expiresAt:new Date(Date.now()-1000)}});
 const mine=(await request(app).get("/teacher-assignments/my").set("Authorization",teacherAuth).expect(200)).body.data;
 expect(mine.subjectAssignments.map((x:any)=>x.sectionId)).not.toContain(section.id);
});
