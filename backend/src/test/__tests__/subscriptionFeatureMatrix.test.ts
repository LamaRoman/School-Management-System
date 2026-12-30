import request from "supertest";
import sharp from "sharp";
import {S3Client} from "@aws-sdk/client-s3";
import {app,fixturePrisma as db,cleanDatabase,disconnectDatabase,seedSchoolContext,createTestUser,loginAs,authHeader} from "../helpers";
import {DAY_MS,PLAN_FEATURES} from "../../modules/subscriptions/subscription.policy";
import {todayInNepalBS} from "../../modules/fees/payments/feeReceiptDate.service";
import {nepaliMonths} from "../../modules/fees/billing/feeObligations.service";

const now=()=>new Date();
const day=(n:number)=>new Date(Date.now()+n*DAY_MS);

describe("fresh nonlegacy school subscription feature matrix",()=>{
 let ctx:Awaited<ReturnType<typeof seedSchoolContext>>,admin:string,accountant:string,teacher:string,superAdmin:string,accountantId:string,accountantEmail:string,examId:string,subjectId:string,photo:Buffer;
 let categoryId:string,obsId:string;
 const date=todayInNepalBS(),month=nepaliMonths[Number(date.split("/")[1])-1];
 const get=(path:string,auth=admin)=>request(app).get(path).set("Authorization",auth);
 const post=(path:string,body:object,auth=admin)=>request(app).post(path).set("Authorization",auth).send(body);
 const update=(body:object)=>request(app).put("/super-admin/schools/"+ctx.school.id+"/subscription").set("Authorization",superAdmin).send({reason:"Synthetic feature matrix QA",...body});
 const scope=()=>"?academicYearId="+ctx.year.id;
 const newGallery=()=>request(app).post("/gallery").set("Authorization",admin).field("caption","Synthetic QA").attach("photos",photo,"matrix.png");
 const newAnnouncement=()=>request(app).post("/announcements").set("Authorization",admin).attach("image",photo,"matrix.png");
 beforeAll(async()=>{
  jest.replaceProperty(process,"env",{...process.env,AWS_S3_BUCKET:"disposable-matrix-qa",AWS_S3_REGION:"ap-south-1",AWS_ACCESS_KEY_ID:"synthetic-only-key",AWS_SECRET_ACCESS_KEY:"synthetic-only-secret",PUBLIC_MEDIA_BASE_URL:"https://media-stage.example.test"});
  jest.spyOn(S3Client.prototype,"send").mockImplementation(async()=>({}));
  await cleanDatabase();ctx=await seedSchoolContext({schoolCode:"MATRIXQA",withoutSubscription:true,yearBS:date.slice(0,4),studentName:"Synthetic Student"});
  // Same row defaults as a newly created school; no legacy high-water entitlements.
  await db.schoolSubscription.create({data:{schoolId:ctx.school.id}});
  await db.school.update({where:{id:ctx.school.id},data:{websiteUrl:"https://matrix.example.test"}});
  admin=authHeader((await loginAs(ctx.admin.email)).token);
  const a=await createTestUser(ctx.school.id,"ACCOUNTANT");accountantId=a.id;accountantEmail=a.email;accountant=authHeader((await loginAs(a.email)).token);
  const t=await createTestUser(ctx.school.id,"TEACHER");teacher=authHeader((await loginAs(t.email)).token);
  const s=await createTestUser(null,"SUPER_ADMIN");superAdmin=authHeader((await loginAs(s.email)).token);
  examId=(await db.examType.create({data:{academicYearId:ctx.year.id,name:"Synthetic terminal"}})).id;
  subjectId=(await db.subject.create({data:{gradeId:ctx.grade.id,name:"Synthetic subject",fullTheoryMarks:100,fullPracticalMarks:0}})).id;
  photo=await sharp({create:{width:8,height:8,channels:3,background:"blue"}}).png().toBuffer();
 });
 afterAll(async()=>{await cleanDatabase();await disconnectDatabase();jest.restoreAllMocks()});
 it("starts unassigned and blocks writes, not a free legacy school",async()=>{
  const r=await get("/school/subscription").expect(200);expect(r.body.data.status).toBe("UNASSIGNED");expect(r.body.data.features).toEqual([]);
  await post("/fees/categories",{name:"No free write"}).expect(403);
  await update({action:"set_plan",plan:"BASIC",startAt:day(-1),endAt:day(30),graceDays:7}).expect(200);
  const basic=await get("/school/subscription").expect(200);expect(basic.body.data.features).toEqual(PLAN_FEATURES.BASIC);expect(basic.body.data.readableFeatures).toEqual(PLAN_FEATURES.BASIC);
 });
 it("Basic has core student/admin, academic, observations, fee setup and actual collection",async()=>{
  for(const path of ["/school","/academic-years","/grades"+scope(),"/students?sectionId="+ctx.section.id,"/teachers","/admissions"+scope(),"/exam-types"+scope(),"/calendar-events","/notices","/promotion/students?sourceYearId="+ctx.year.id+"&gradeId="+ctx.grade.id]) await get(path).expect(200);
  await post("/admissions",{studentName:"Synthetic admission",applyingForGradeId:ctx.grade.id,academicYearId:ctx.year.id,appliedDate:date}).expect(201);
  await post("/calendar-events",{title:"Synthetic QA event",date,type:"EVENT"}).expect(201);
  await post("/notices",{title:"QA core notice",content:"Synthetic notice",publishDate:date}).expect(201);
  await post("/daily-attendance/bulk",{sectionId:ctx.section.id,academicYearId:ctx.year.id,date,records:[{studentId:ctx.student.id,status:"PRESENT"}]}).expect(200);
  await post("/marks/bulk",{subjectId,examTypeId:examId,academicYearId:ctx.year.id,marks:[{studentId:ctx.student.id,theoryMarks:85}]}).expect(200);
  obsId=(await post("/observations/categories",{gradeId:ctx.grade.id,name:"Synthetic observation"}).expect(201)).body.data.id;
  await post("/observations/results/bulk",{examTypeId:examId,academicYearId:ctx.year.id,entries:[{studentId:ctx.student.id,categoryId:obsId,grade:"A"}]}).expect(200);
  await get("/observations/categories?gradeId="+ctx.grade.id).expect(200);
  await get("/observations/student/"+ctx.student.id+"/"+examId).expect(200);
  await get("/reports/term/"+ctx.student.id+"/"+examId).expect(200);
  await get("/result-status/section/"+ctx.section.id+"/"+examId).expect(200);
  categoryId=(await post("/fees/categories",{name:"Synthetic Basic fee"}).expect(201)).body.data.id;
  await post("/fees/structure",{gradeId:ctx.grade.id,academicYearId:ctx.year.id,feeCategoryId:categoryId,frequency:"MONTHLY",amount:100,effectiveMonth:month}).expect(201);
  const result=await post("/fees/payments/bulk",{studentId:ctx.student.id,academicYearId:ctx.year.id,paymentDate:date,paymentMethod:"CASH",items:[{feeCategoryId:categoryId,amount:50,paidMonth:month}]}).expect(201);
  expect((await get("/fees/receipt/"+result.body.data.receiptNumber).expect(200)).body.data).toBeTruthy();
  await get("/accountant-reports/payment-history"+scope()).expect(200);
  await get("/accountant-reports/monthly-summary"+scope()).expect(200);
  const summary=await get("/analytics/dashboard"+scope()).expect(200);
  expect(summary.body.data.classAverages).toEqual([]);expect(summary.body.data.termComparison).toEqual([]);
  await get("/school",teacher).expect(200);
 });
 it("fresh Basic denies Standard and Pro endpoints, including direct accountant reads",async()=>{
  // Authenticate a fresh accountant token after Basic activation, not only an old token.
  accountant=authHeader((await loginAs(accountantEmail)).token);
  for(const path of ["/fees/categories","/students","/accountant-reports/academic-year-backup"+scope(),"/accountant-reports/dashboard-collections","/parent-portal/management","/accounting/ledgers","/inventory/catalog"]) await get(path,accountant).expect(403);
  await get("/auth/me",accountant).expect(200);await get("/school/subscription",accountant).expect(200);
  for(const path of ["/staff","/seating/rooms","/accountant-reports/defaulters"+scope(),"/accountant-reports/discounts"+scope(),"/parent-portal/report-admin","/accounting/ledgers","/inventory/catalog","/gallery","/gallery/usage","/announcements"]) await get(path).expect(403);
  await post("/seating/rooms",{name:"Not allowed",capacity:15}).expect(403);
  await post("/fees/categories",{name:"Accountant blocked"},accountant).expect(403);
  await newGallery().expect(403);await newAnnouncement().expect(403);
 });
 it("Standard trial opens Standard features then conversion keeps paid Standard",async()=>{
  await update({action:"grant_trial",plan:"STANDARD",durationDays:7}).expect(200);
  const trial=await get("/school/subscription").expect(200);expect(trial.body.data.status).toBe("TRIAL");expect(trial.body.data.features).toEqual(PLAN_FEATURES.STANDARD);
  await update({action:"renew",plan:"STANDARD",startAt:now(),endAt:day(30)}).expect(200);
  const paid=await get("/school/subscription").expect(200);expect(paid.body.data.status).toBe("ACTIVE");expect(paid.body.data.features).toEqual(PLAN_FEATURES.STANDARD);expect(paid.body.data.trialPlan).toBeNull();
 });
 it("Standard accountant, seating, advanced notices/reports, analytics, parent and year Excel actual endpoints",async()=>{
  await get("/staff").expect(200);
  await request(app).put("/staff/"+accountantId+"/toggle").set("Authorization",admin).send({}).expect(200);
  await request(app).put("/staff/"+accountantId+"/toggle").set("Authorization",admin).send({}).expect(200);
  await get("/fees/categories",accountant).expect(200);
  await post("/fees/categories",{name:"Synthetic Standard accountant fee"},accountant).expect(201);
  await post("/fees/categories",{name:"Admin finance separation"}).expect(403);
  await post("/seating/rooms",{name:"QA Room",capacity:30}).expect(201);
  await get("/seating/rooms").expect(200);
  await post("/seating/generate",{examTypeId:examId,academicYearId:ctx.year.id,gradeIds:[ctx.grade.id],method:"sequential"}).expect(200);
  await get("/seating/allocations"+scope()+"&examTypeId="+examId).expect(200);
  await post("/fees/notices",{studentId:ctx.student.id,academicYearId:ctx.year.id,month},accountant).expect(200);
  await get("/fees/notices"+scope(),accountant).expect(200);
  for(const path of ["/accountant-reports/defaulters"+scope(),"/accountant-reports/discounts"+scope(),"/accountant-reports/academic-year-backup"+scope()]) await get(path,accountant).expect(200);
  const analytics=await get("/analytics/dashboard"+scope()).expect(200);expect(analytics.body.data.classAverages.length).toBeGreaterThan(0);expect(analytics.body.data.termComparison.length).toBeGreaterThan(0);
  const p=await post("/parent-portal/management/accounts",{email:"matrix-parent@example.test",studentIds:[ctx.student.id],relationship:"GUARDIAN"},accountant).expect(200);
  expect(p.body.data.id).toBeTruthy();await get("/parent-portal/management",accountant).expect(200);
  for(const path of ["/accounting/ledgers","/inventory/catalog"])await get(path,accountant).expect(403);
  for(const path of ["/gallery","/gallery/usage","/announcements"])await get(path).expect(403);
  await newGallery().expect(403);await newAnnouncement().expect(403);
  await post("/accounting/ledgers/starter",{},accountant).expect(403);
  await post("/inventory/groups",{name:"Denied Standard stock"},accountant).expect(403);
 });
 it("Pro trial unlocks accounting/inventory/website; purchase keeps access and add-on remains metadata",async()=>{
  await update({action:"grant_trial",plan:"PRO",durationDays:7}).expect(200);
  expect((await get("/school/subscription").expect(200)).body.data.features).toEqual(PLAN_FEATURES.PRO);
  await update({action:"renew",plan:"PRO",startAt:now(),endAt:day(30)}).expect(200);
  await update({action:"set_staff_addon",staffAttendanceAddon:true,staffAttendanceSeats:29}).expect(200);
  const pro=await get("/school/subscription").expect(200);expect(pro.body.data.features).toEqual(PLAN_FEATURES.PRO);expect(pro.body.data.staffAttendanceSeats).toBe(29);
  await post("/accounting/ledgers/starter",{},accountant).expect(201);
  await get("/accounting/ledgers",accountant).expect(200);
  await post("/inventory/groups",{name:"Synthetic Pro stock"},accountant).expect(201);
  await get("/inventory/catalog",accountant).expect(200);
  await newGallery().expect(201);await newAnnouncement().expect(201);
  const usage=await get("/gallery/usage").expect(200);expect(usage.body.data.usedBytes).toBeGreaterThan(0);
  expect((await get("/gallery").expect(200)).body.data.length).toBe(1);expect((await get("/announcements").expect(200)).body.data.length).toBe(1);
  expect((await request(app).get("/public/gallery/MATRIXQA").expect(200)).body.data.length).toBe(1);
  expect((await request(app).get("/public/announcements/MATRIXQA").expect(200)).body.data).toBeTruthy();
  await get("/accountant-reports/academic-year-backup"+scope(),accountant).expect(200);
 });
 it("scheduled downgrade retains previously opened history as read-only; expiry blocks all new writes",async()=>{
  // Simulate elapsed time on isolated synthetic school only.
  const paid=await db.schoolSubscription.findUniqueOrThrow({where:{schoolId:ctx.school.id}});
  await update({action:"schedule_plan",plan:"BASIC",startAt:paid.periodEnd,endAt:new Date(paid.periodEnd!.getTime()+30*DAY_MS)}).expect(200);
  await db.schoolSubscription.update({where:{schoolId:ctx.school.id},data:{periodStart:day(-40),periodEnd:day(-1),nextPeriodStart:day(-1),nextPeriodEnd:day(29)}});
  const downgraded=await get("/school/subscription").expect(200);expect(downgraded.body.data.features).toEqual(PLAN_FEATURES.BASIC);expect(downgraded.body.data.readableFeatures).toEqual(PLAN_FEATURES.PRO);
  for(const path of ["/staff","/seating/rooms","/gallery","/announcements","/accounting/ledgers","/inventory/catalog"])await get(path).expect(200);
  await get("/accountant-reports/academic-year-backup"+scope(),accountant).expect(200);
  await get("/accounting/ledgers",accountant).expect(200);
  const analytics=await get("/analytics/dashboard"+scope()).expect(200);expect(analytics.body.data.classAverages.length).toBeGreaterThan(0);
  await post("/seating/rooms",{name:"No",capacity:3}).expect(403);await newGallery().expect(403);await newAnnouncement().expect(403);
  await post("/fees/categories",{name:"No accountant write"},accountant).expect(403);await post("/accounting/ledgers/starter",{},accountant).expect(403);await post("/inventory/groups",{name:"No"},accountant).expect(403);
  await post("/fees/categories",{name:"Basic still writes"}).expect(201);
  await db.schoolSubscription.update({where:{schoolId:ctx.school.id},data:{nextPeriodStart:day(-40),nextPeriodEnd:day(-8)}});
  const expired=await get("/school/subscription").expect(200);expect(expired.body.data.status).toBe("EXPIRED");expect(expired.body.data.features).toEqual([]);expect(expired.body.data.readOnly).toBe(true);expect(expired.body.data.staffAttendanceAddon).toBe(false);
  await get("/fees/categories").expect(200);await post("/fees/categories",{name:"Expired write blocked"}).expect(403);
  await get("/accountant-reports/academic-year-backup"+scope(),accountant).expect(200);await get("/gallery").expect(200);await newGallery().expect(403);
 });
});
