/** Staff-only self-service recovery replaces the retired administrator resets. */
import request from "supertest";
import { setTimeout as delay } from "node:timers/promises";
import {
  app, fixturePrisma, cleanDatabase, disconnectDatabase, createTestSchool, createTestUser,
  createTestTeacher, loginAs, authHeader,
} from "../helpers";
import * as delivery from "../../modules/auth/staffEmailDelivery";
const sent = jest.spyOn(delivery, "sendStaffAccountEmail").mockResolvedValue();
jest.spyOn(delivery, "staffEmailDeliveryConfigured").mockReturnValue(true);
let adminToken:string, teacherId:string, accountantUserId:string;
const login=(email:string,password:string)=>request(app).post("/auth/login").send({email,password});
async function lockOut(email:string) {
  for(let i=0;i<5;i++) await login(email,"wrong-password").expect(401);
  await login(email,"Test@123").expect(429);
}
beforeAll(async()=>{
  await cleanDatabase();
  const school=await createTestSchool();
  await createTestUser(school.id,"ADMIN",{email:"admin@reset.test"});
  adminToken=(await loginAs("admin@reset.test")).token;
  const teacher=await createTestTeacher(school.id,{email:"teacher@reset.test"});
  teacherId=teacher.id;
  await createTestUser(school.id,"TEACHER",{email:"teacher@reset.test",teacherId});
  accountantUserId=(await createTestUser(school.id,"ACCOUNTANT",{email:"acc@reset.test"})).id;
});
afterAll(async()=>{jest.restoreAllMocks();await cleanDatabase();await disconnectDatabase();});
it("even the school admin cannot set a teacher or accountant password through retired endpoints",async()=>{
  const teacherBefore=await fixturePrisma.user.findUniqueOrThrow({where:{email:"teacher@reset.test"},select:{password:true,sessionVersion:true}});
  const accBefore=await fixturePrisma.user.findUniqueOrThrow({where:{id:accountantUserId},select:{password:true,sessionVersion:true}});
  await request(app).post(`/teachers/${teacherId}/reset-password`).set("Authorization",authHeader(adminToken)).send({newPassword:"Forbidden123"}).expect(404);
  await request(app).put(`/staff/${accountantUserId}/reset-password`).set("Authorization",authHeader(adminToken)).send({password:"Forbidden123"}).expect(404);
  expect(await fixturePrisma.user.findUniqueOrThrow({where:{email:"teacher@reset.test"},select:{password:true,sessionVersion:true}})).toEqual(teacherBefore);
  expect(await fixturePrisma.user.findUniqueOrThrow({where:{id:accountantUserId},select:{password:true,sessionVersion:true}})).toEqual(accBefore);
});
it.each(["teacher@reset.test","acc@reset.test"])("self-service %s clears lockout, invalidates old passwords and sessions",async(email)=>{
  const old=await loginAs(email);
  await lockOut(email);
  await request(app).post("/auth/staff/forgot-password").send({email}).expect(202);
  let mail: (typeof sent.mock.calls)[number]|undefined;
  for(let i=0;i<50;i++){mail=sent.mock.calls.find(([to,,text])=>to===email&&text.includes("/reset-password#"));if(mail)break;await delay(20);}
  expect(mail).toBeDefined();
  const link=new URL(mail![2].split("\n").find(line=>line.startsWith("http"))!);
  const token=new URLSearchParams(link.hash.slice(1)).get("token");
  await request(app).post("/auth/staff/reset-password").send({token,password:"NewOwnPassword123"}).expect(200);
  await login(email,"NewOwnPassword123").expect(200);
  await login(email,"Test@123").expect(401);
  await request(app).post("/auth/refresh").send({refreshToken:old.refreshToken}).expect(401);
  await request(app).post("/auth/staff/reset-password").send({token,password:"AnotherOwnPassword123"}).expect(400);
});
