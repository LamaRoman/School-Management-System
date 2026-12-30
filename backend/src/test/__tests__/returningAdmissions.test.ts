import request from "supertest";
import { app, fixturePrisma, cleanDatabase, disconnectDatabase, createTestSchool, createTestAcademicYear, createTestGrade, createTestSection, createTestStudent, createTestUser, createTestFeeCategory, authHeader, loginAs } from "../helpers";
let schoolId:string, oldYear:string, newYear:string, oldGrade:string, oldSection:string, sameSection:string, nextSection:string, nextSectionB:string, jumpSection:string, foreignSection:string, foreignStudent:string;
let admin:string, accountant:string, teacher:string, foreignAccountant:string, basicAdmin:string, basicSchoolId:string;
const actor = async (sid:string, role:"ADMIN"|"ACCOUNTANT"|"TEACHER") => authHeader((await loginAs((await createTestUser(sid,role)).email)).token);
const base = "/admissions/placements";
const list = (auth:string, mode:string, search="") => request(app).get(base).set("Authorization",auth).query({mode,search});
const enroll = (auth:string, studentId:string, newSectionId:string, rollNo=1) => request(app).post(base+"/returning").set("Authorization",auth).send({studentId,newSectionId,rollNo,feeStartMonth:"Baisakh"});
const transfer = (auth:string, studentId:string, newSectionId:string, rollNo=1) => request(app).post(base+"/transfer").set("Authorization",auth).send({studentId,newSectionId,rollNo});
beforeAll(async()=>{
 await cleanDatabase(); const s=await createTestSchool();schoolId=s.id;
 oldYear=(await createTestAcademicYear(s.id,{yearBS:"2083",isActive:false})).id;
 newYear=(await createTestAcademicYear(s.id,{yearBS:"2084",isActive:true})).id;
 oldGrade=(await createTestGrade(oldYear,{name:"Grade V",displayOrder:5})).id;
 oldSection=(await createTestSection(oldGrade,{name:"A"})).id;
 sameSection=(await createTestSection((await createTestGrade(newYear,{name:"Grade V",displayOrder:5})).id,{name:"A"})).id;
 const next=await createTestGrade(newYear,{name:"Grade VI",displayOrder:6});
 nextSection=(await createTestSection(next.id,{name:"A"})).id;nextSectionB=(await createTestSection(next.id,{name:"B"})).id;
 jumpSection=(await createTestSection((await createTestGrade(newYear,{name:"Grade VII",displayOrder:7})).id)).id;
 admin=await actor(s.id,"ADMIN");accountant=await actor(s.id,"ACCOUNTANT");teacher=await actor(s.id,"TEACHER");
 const f=await createTestSchool();const fy=await createTestAcademicYear(f.id,{yearBS:"2084"});foreignSection=(await createTestSection((await createTestGrade(fy.id,{name:"Grade VI",displayOrder:6})).id)).id;
 const fo=await createTestAcademicYear(f.id,{yearBS:"2083",isActive:false});foreignStudent=(await createTestStudent((await createTestSection((await createTestGrade(fo.id,{name:"Grade V",displayOrder:5})).id)).id,{name:"Foreign Student"})).id;foreignAccountant=await actor(f.id,"ACCOUNTANT");
 const basic=await createTestSchool();basicSchoolId=basic.id;await fixturePrisma.schoolSubscription.update({where:{schoolId:basic.id},data:{paidPlan:"BASIC",maxPlanEver:"BASIC"}});basicAdmin=await actor(basic.id,"ADMIN");
});
afterAll(async()=>{await cleanDatabase();await disconnectDatabase();});
it("limits returning search to the school's prior-year active records; defaults to next grade without marks or approval",async()=>{
 const student=await createTestStudent(oldSection,{name:"Returning Aarav",rollNo:21});
 await createTestStudent(nextSection,{name:"Returning already enrolled",rollNo:50});
 const body=(await list(accountant,"returning","Returning").expect(200)).body.data;
 expect(body).toHaveLength(1);expect(body[0]).toMatchObject({id:student.id,nextGrade:{name:"Grade VI"},sameGrade:{name:"Grade V"}});
 expect((await list(accountant,"returning","Foreign").expect(200)).body.data).toHaveLength(0);
 expect((await list(foreignAccountant,"returning","Returning").expect(200)).body.data).toHaveLength(0);
 await list(admin,"returning").expect(403);await list(teacher,"returning").expect(403);await list(basicAdmin,"returning").expect(200);
 await request(app).get(base).query({mode:"returning"}).expect(401);
});
it("re-enrolls the same student ID even without passing; preserves source marks/GPA, history, and creates one fee start/admission",async()=>{
 const student=await createTestStudent(oldSection,{name:"Returning low marks",rollNo:22});
 await fixturePrisma.consolidatedResult.create({data:{studentId:student.id,academicYearId:oldYear,gradeId:oldGrade,totalGpa:1.2,totalPercentage:24,promoted:false}});
 const count=await fixturePrisma.student.count();
 await enroll(accountant,student.id,jumpSection,6).expect(400);await enroll(accountant,student.id,foreignSection,6).expect(404);
 await enroll(accountant,foreignStudent,nextSection,6).expect(404);await enroll(teacher,student.id,nextSection,6).expect(403);await enroll(admin,student.id,nextSection,6).expect(403);
 await enroll(accountant,student.id,nextSection,6).expect(200);
 expect(await fixturePrisma.student.count()).toBe(count);
 expect(await fixturePrisma.student.findUnique({where:{id:student.id}})).toMatchObject({sectionId:nextSection,rollNo:6});
 expect(await fixturePrisma.studentYearPlacement.findUnique({where:{studentId_academicYearId:{studentId:student.id,academicYearId:oldYear}}})).toMatchObject({sectionId:oldSection,rollNo:22});
 expect(await fixturePrisma.consolidatedResult.findUnique({where:{studentId_academicYearId:{studentId:student.id,academicYearId:oldYear}}})).toMatchObject({totalGpa:1.2,totalPercentage:24,promoted:true,promotedTo:"Grade VI"});
 expect(await fixturePrisma.studentFeeStart.findUnique({where:{studentId_academicYearId:{studentId:student.id,academicYearId:newYear}}})).toMatchObject({month:1});
 expect(await fixturePrisma.admission.count({where:{studentName:student.name,academicYearId:newYear,status:"ENROLLED"}})).toBe(1);
 expect(await fixturePrisma.auditLog.count({where:{entityId:student.id,action:"RETURNING_STUDENT_ENROLLED"}})).toBe(1);
 await enroll(accountant,student.id,nextSectionB,6).expect(400);
 expect((await list(accountant,"returning",student.name).expect(200)).body.data).toHaveLength(0);
});
it("permits repeating and refuses roll collision atomically",async()=>{
 const student=await createTestStudent(oldSection,{name:"Returning repeat",rollNo:23});
 await createTestStudent(sameSection,{name:"Existing roll holder",rollNo:3});
 await enroll(accountant,student.id,sameSection,3).expect(409);
 expect(await fixturePrisma.student.findUnique({where:{id:student.id}})).toMatchObject({sectionId:oldSection,rollNo:23});
 expect(await fixturePrisma.studentFeeStart.count({where:{studentId:student.id,academicYearId:newYear}})).toBe(0);
 await enroll(accountant,student.id,sameSection,4).expect(200);
 expect(await fixturePrisma.consolidatedResult.findUnique({where:{studentId_academicYearId:{studentId:student.id,academicYearId:oldYear}}})).toMatchObject({promoted:false,promotedTo:null});
});
it("only one concurrent re-admission succeeds; section transfer stays in active grade",async()=>{
 const student=await createTestStudent(oldSection,{name:"Returning concurrent",rollNo:24});
 const responses=await Promise.all([enroll(accountant,student.id,nextSection,7),enroll(accountant,student.id,nextSectionB,7)]);
 expect(responses.filter(r=>r.status===200)).toHaveLength(1);
 expect(responses.filter(r=>[400,409].includes(r.status))).toHaveLength(1);
 expect(await fixturePrisma.admission.count({where:{studentName:student.name,academicYearId:newYear,status:"ENROLLED"}})).toBe(1);
 const current=(await fixturePrisma.student.findUniqueOrThrow({where:{id:student.id}})).sectionId;const dest=current===nextSection?nextSectionB:nextSection;
 await transfer(accountant,student.id,jumpSection,8).expect(400);await transfer(accountant,student.id,foreignSection,8).expect(404);
 await transfer(admin,student.id,dest,8).expect(403);await transfer(accountant,student.id,dest,8).expect(200);
 expect(await fixturePrisma.student.findUnique({where:{id:student.id}})).toMatchObject({sectionId:dest,rollNo:8});
 expect(await fixturePrisma.studentYearPlacement.findUnique({where:{studentId_academicYearId:{studentId:student.id,academicYearId:oldYear}}})).toMatchObject({sectionId:oldSection,rollNo:24});
});
it("highest grade has no next grade and permits same-grade repeat only",async()=>{
 const source=(await createTestGrade(oldYear,{name:"Grade VII",displayOrder:7})).id;
 const student=await createTestStudent((await createTestSection(source)).id,{name:"Highest grade",rollNo:35});
 const row=(await list(accountant,"returning",student.name).expect(200)).body.data[0];expect(row.nextGrade).toBeNull();expect(row.sameGrade.name).toBe("Grade VII");
 await enroll(accountant,student.id,nextSection,35).expect(400);
});

it("Basic school's admin can re-admit and transfer; an unverified accountant cannot",async()=>{
 const old=await createTestAcademicYear(basicSchoolId,{yearBS:"2083",isActive:false});
 const cur=await createTestAcademicYear(basicSchoolId,{yearBS:"2084"});
 const oldGrade=await createTestGrade(old.id,{name:"Grade V",displayOrder:5});
 const nextGrade=await createTestGrade(cur.id,{name:"Grade VI",displayOrder:6});
 const source=await createTestSection(oldGrade.id);const a=await createTestSection(nextGrade.id,{name:"A"});const b=await createTestSection(nextGrade.id,{name:"B"});
 const student=await createTestStudent(source.id,{name:"Basic returning",rollNo:1});
 const unverified=await createTestUser(schoolId,"ACCOUNTANT",{emailVerifiedAt:null});const unauth=authHeader((await loginAs(unverified.email)).token);
 await list(unauth,"returning").expect(403);
 await enroll(basicAdmin,student.id,a.id,1).expect(200);await transfer(basicAdmin,student.id,b.id,1).expect(200);
});
it("rejects new-year fee collection before re-admission without changing old records",async()=>{
 const student=await createTestStudent(oldSection,{name:"Returning fee guard",rollNo:26});
 const category=await createTestFeeCategory(schoolId,{name:"Returning tuition"});
 const response=await request(app).post("/fees/payments/bulk").set("Authorization",accountant).send({studentId:student.id,academicYearId:newYear,paymentDate:"2083/09/15",paymentMethod:"CASH",items:[{feeCategoryId:category.id,amount:100,paidMonth:"Baisakh"}]}).expect(409);
 expect(response.body.error).toContain("Re-enroll the returning student");
 expect(await fixturePrisma.feePayment.count({where:{studentId:student.id}})).toBe(0);
});
