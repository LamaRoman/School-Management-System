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

const findMatches=(authorization:string, search:string)=>request(app).get("/admissions/search-students").set("Authorization",authorization).query({search});
it("unified search distinguishes same-name returning, enrolled and pending records without leaking another school or photos",async()=>{
 const a=await fixturePrisma.student.create({data:{name:"Matching Name",sectionId:oldSection,rollNo:41,dateOfBirth:"2072/01/01",guardianName:"Guardian A",guardianPhone:"9999999999",photo:"private-photo"}});
 const b=await fixturePrisma.student.create({data:{name:"Matching Name",sectionId:nextSection,rollNo:42,dateOfBirth:"2073/02/02",fatherName:"Guardian B"}});
 const c=await fixturePrisma.student.create({data:{name:"Matching Name",sectionId:foreignSection,rollNo:43,dateOfBirth:"2074/03/03",guardianName:"Foreign"}});
 await fixturePrisma.student.createMany({data:[{name:"Matching Name",sectionId:oldSection,rollNo:44,dateOfBirth:"2071/04/04",guardianName:"Guardian D"},{name:"Matching Name",sectionId:nextSectionB,rollNo:45,dateOfBirth:"2072/05/05",guardianName:"Guardian E"},{name:"Matching Name",sectionId:oldSection,rollNo:46,dateOfBirth:"2073/06/06",guardianName:"Guardian F",isActive:false}]});
 const draft=await fixturePrisma.admission.create({data:{studentName:"Matching Name",dateOfBirth:"2075/04/04",guardianName:"Guardian C",academicYearId:newYear,applyingForGradeId:(await fixturePrisma.section.findUniqueOrThrow({where:{id:nextSection}})).gradeId,appliedDate:"2084/01/01",status:"PENDING"}});
 const body=(await findMatches(accountant,"Matching Name").expect(200)).body.data;
 expect(body.students).toHaveLength(5);
 for(const query of ["matching", "MATCHING NAME", "name"]) {const partial=(await findMatches(accountant,query).expect(200)).body.data;expect(partial.students.map(row=>row.id).sort()).toEqual(body.students.map(row=>row.id).sort());}expect(body.students).toEqual(expect.arrayContaining([expect.objectContaining({id:a.id,classification:"RETURNING",dateOfBirth:"2072/01/01",guardianName:"Guardian A",nextGrade:expect.objectContaining({name:"Grade VI"}),canReenroll:true}),expect.objectContaining({id:b.id,classification:"ENROLLED",dateOfBirth:"2073/02/02",guardianName:"Guardian B",canReenroll:false})]));
 expect(body.applications).toEqual([expect.objectContaining({id:draft.id,status:"PENDING",guardianName:"Guardian C"})]);
 expect(body.students.every(row=>!("guardianPhone" in row)&&!("photo" in row))).toBe(true);
 expect(body.students.some(row=>row.id===c.id)).toBe(false);
 expect((await findMatches(foreignAccountant,"Matching Name").expect(200)).body.data.students.map(row=>row.id)).toEqual([c.id]);
 await findMatches(admin,"Matching Name").expect(200);await findMatches(teacher,"Matching Name").expect(403);
 await request(app).get("/admissions/search-students").query({search:"Matching"}).expect(401);await findMatches(accountant," ").expect(400);
 expect((await findMatches(accountant,"No such person 984321").expect(200)).body.data).toEqual({students:[],applications:[],hasMore:false});
 await enroll(accountant,a.id,nextSectionB,41).expect(200);
 expect((await findMatches(accountant,"Matching Name").expect(200)).body.data.students).toContainEqual(expect.objectContaining({id:a.id,classification:"ENROLLED",canReenroll:false}));
});
it.each([8,10])("derives completion for a school ending at Grade %i and keeps repeat available with no record mutation",async(max)=>{
 const school=await createTestSchool(); const old=await createTestAcademicYear(school.id,{yearBS:"2083",isActive:false}); const active=await createTestAcademicYear(school.id,{yearBS:"2084"});
 const sourceGrade=await createTestGrade(old.id,{name:`Grade ${max}`,displayOrder:max});const sameGrade=await createTestGrade(active.id,{name:`Grade ${max}`,displayOrder:max});
 const source=await createTestSection(sourceGrade.id);const destination=await createTestSection(sameGrade.id);
 const student=await createTestStudent(source.id,{name:`Highest grade ${max}`,rollNo:1});const auth=await actor(school.id,"ACCOUNTANT");
 const result=(await findMatches(auth,student.name).expect(200)).body.data.students[0];
 expect(result).toMatchObject({id:student.id,classification:"COMPLETED_HIGHEST_GRADE",nextGrade:null,sameGrade:{id:sameGrade.id},canReenroll:true});
 expect(await fixturePrisma.student.findUnique({where:{id:student.id}})).toMatchObject({status:"ACTIVE",sectionId:source.id});
 await enroll(auth,student.id,destination.id,1).expect(200);expect((await findMatches(auth,student.name).expect(200)).body.data.students[0]).toMatchObject({classification:"ENROLLED",canReenroll:false});
});
it("does not call incomplete year setup graduation or expose inactive students as eligible",async()=>{
 const school=await createTestSchool(); const old=await createTestAcademicYear(school.id,{yearBS:"2083",isActive:false});const active=await createTestAcademicYear(school.id,{yearBS:"2084"});
 const v=await createTestGrade(old.id,{name:"Grade V",displayOrder:5});await createTestGrade(old.id,{name:"Grade VI",displayOrder:6});const source=await createTestSection(v.id);
 await createTestGrade(active.id,{name:"Grade V",displayOrder:5});const a=await createTestStudent(source.id,{name:"Setup not complete",rollNo:5});const b=await createTestStudent(source.id,{name:"Setup not complete",rollNo:6});await fixturePrisma.student.update({where:{id:b.id},data:{isActive:false}});
 const auth=await actor(school.id,"ACCOUNTANT");const matches=(await findMatches(auth,"Setup not complete").expect(200)).body.data.students;
 expect(matches).toEqual(expect.arrayContaining([expect.objectContaining({id:a.id,classification:"RETURNING",nextGrade:null}),expect.objectContaining({id:b.id,classification:"INACTIVE",canReenroll:false})]));
});
