import request from "supertest";
import { app, fixturePrisma as db, cleanDatabase, disconnectDatabase, seedSchoolContext, createTestUser, createTestTeacher, loginAs, authHeader } from "../helpers";
import { profileFieldNames } from "../../modules/users/students/studentProfileFields";

let context: Awaited<ReturnType<typeof seedSchoolContext>>;
let office: string, accountant: string, teacher: string, foreign: string;
const example = { fatherPhone: "9800000001", motherPhone: "9800000002", guardianPhone: "9800000003",
  fatherOccupation: "Engineer", motherOccupation: "Tailor", foodAllergy: "Peanuts",
  governmentStudentId: "0000123", parentEmail: "parent@synthetic.test", transportationRequired: false,
  medicalCondition: "Asthma", medicalDetails: "Keep inhaler available" };

beforeAll(async()=>{
  await cleanDatabase();
  context=await seedSchoolContext({schoolCode:"SPRO",adminEmail:"profile-admin@synthetic.test"});
  const other=await seedSchoolContext({schoolCode:"SPOT",adminEmail:"other-profile-admin@synthetic.test"});
  office=authHeader((await loginAs(context.admin.email)).token);
  foreign=authHeader((await loginAs(other.admin.email)).token);
  accountant=authHeader((await loginAs((await createTestUser(context.school.id,"ACCOUNTANT")).email)).token);
  const staff=await createTestTeacher(context.school.id);
  await db.teacherAssignment.create({data:{teacherId:staff.id,sectionId:context.section.id,isClassTeacher:true}});
  teacher=authHeader((await loginAs((await createTestUser(context.school.id,"TEACHER",{teacherId:staff.id})).email)).token);
});
afterAll(async()=>{await cleanDatabase();await disconnectDatabase()});

it("preserves the optional profile fields across application edit, enrollment and student edits",async()=>{
  const created=await request(app).post("/admissions").set("Authorization",accountant).send({studentName:"Synthetic applicant",academicYearId:context.year.id,applyingForGradeId:context.grade.id,appliedDate:"2081/01/05",...example}).expect(201);
  expect(created.body.data).toMatchObject(example);
  const path="/admissions/"+created.body.data.id;
  await request(app).put(path).set("Authorization",accountant).send({fatherOccupation:"Teacher",motherOccupation:" ",transportationRequired:true,governmentStudentId:" 0000123 "}).expect(200);
  const revised=(await request(app).get(path).set("Authorization",accountant).expect(200)).body.data;
  const expected={...example,fatherOccupation:"Teacher",motherOccupation:null,transportationRequired:true};
  expect(revised).toMatchObject(expected);
  await request(app).post(path+"/approve").set("Authorization",accountant).send({reviewedDate:"2081/01/06"}).expect(200);
  const enrolled=(await request(app).post(path+"/enroll").set("Authorization",accountant).send({sectionId:context.section.id,feeStartMonth:"Baisakh"}).expect(200)).body.data;
  const studentPath="/students/"+enrolled.studentId;
  expect((await request(app).get(studentPath).set("Authorization",accountant).expect(200)).body.data).toMatchObject(expected);
  const updated=(await request(app).put(studentPath).set("Authorization",office).send({transportationRequired:false,foodAllergy:"",medicalDetails:null,parentEmail:"  "}).expect(200)).body.data;
  expect(updated).toMatchObject({...expected,transportationRequired:false,foodAllergy:null,medicalDetails:null,parentEmail:null});
  expect(updated.id).toBe(enrolled.studentId);expect(updated.governmentStudentId).toBe("0000123");
  expect(await db.student.findUnique({where:{id:enrolled.studentId}})).toMatchObject({transportationRequired:false,guardianPhone:example.guardianPhone});
});

it("validates optional inputs, without forcing government ID or conflating contact numbers",async()=>{
  const path="/students/"+context.student.id;
  const before=(await request(app).get(path).set("Authorization",office).expect(200)).body.data;
  expect(before.governmentStudentId).toBeNull();expect(before.transportationRequired).toBeNull();
  await request(app).put(path).set("Authorization",office).send({parentEmail:"invalid-email"}).expect(400);
  await request(app).put(path).set("Authorization",office).send({transportationRequired:"yes"}).expect(400);
  await request(app).put(path).set("Authorization",office).send({governmentStudentId:123}).expect(400);
  await request(app).put(path).set("Authorization",office).send({medicalDetails:"a".repeat(2001)}).expect(400);
  await request(app).put(path).set("Authorization",office).send(example).expect(200);
  const rows=(await request(app).get("/students").query({search:context.student.name}).set("Authorization",office).expect(200)).body.data;
  expect(rows.find((row:{id:string})=>row.id===context.student.id)).toMatchObject(example);
});

it("keeps private fields out of teacher and section-roster output and blocks unauthorized edits",async()=>{
  const path="/students/"+context.student.id;
  await db.student.update({where:{id:context.student.id},data:example});
  const detail=(await request(app).get(path).set("Authorization",teacher).expect(200)).body.data;
  const roster=(await request(app).get("/students").query({sectionId:context.section.id}).set("Authorization",teacher).expect(200)).body.data;
  const section=(await request(app).get("/sections/"+context.section.id).set("Authorization",teacher).expect(200)).body.data;
  for(const key of profileFieldNames){expect(detail).not.toHaveProperty(key);for(const row of roster)expect(row).not.toHaveProperty(key);for(const row of section.students)expect(row).not.toHaveProperty(key);}
  await request(app).put(path).set("Authorization",teacher).send({governmentStudentId:"changed"}).expect(403);
  await request(app).get(path).set("Authorization",foreign).expect(404);
  await request(app).put(path).set("Authorization",foreign).send({fatherPhone:"changed"}).expect(404);
  const changed=(await request(app).put(path).set("Authorization",teacher).send({address:"Synthetic town"}).expect(200)).body.data;
  for(const key of profileFieldNames)expect(changed).not.toHaveProperty(key);
  expect(await db.student.findUnique({where:{id:context.student.id}})).toMatchObject(example);
});
