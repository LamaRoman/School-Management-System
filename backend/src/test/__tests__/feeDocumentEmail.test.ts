import request from "supertest";
import { randomUUID } from "node:crypto";
import { app, fixturePrisma as db, cleanDatabase, disconnectDatabase, seedSchoolContext, createTestUser, createTestFeeCategory, loginAs, authHeader } from "../helpers";
import { todayInNepalBS } from "../../modules/fees/payments/feeReceiptDate.service";
import * as transport from "../../modules/fees/email/feeDocumentEmail.transport";
import { renderFeeDocumentEmail } from "../../modules/fees/email/feeDocumentEmail.template";
const configured=jest.spyOn(transport,"emailConfigured").mockReturnValue(true);
const deliver=jest.spyOn(transport,"deliverFeeDocument").mockResolvedValue({status:"ACCEPTED",providerId:"mock-provider-id"});
let a:Awaited<ReturnType<typeof seedSchoolContext>>, b:typeof a, acc:string,admin:string,other:string,parentToken:string,teacher:string,guardianId:string,otherGuardianId:string,categoryId:string,receiptNumber:string;
const date=todayInNepalBS(), yearBS=date.slice(0,4);
const endpoint="/fees/document-email";
const email="qa-guardian-a@synthetic.test";
const notice=()=>({kind:"NOTICE",studentId:a.student.id,academicYearId:a.year.id,month:"Baisakh"});
const receipt=()=>({kind:"RECEIPT",receiptNumber});
const get=(auth:string,target:Record<string,string>)=>request(app).get(endpoint).set("Authorization",auth).query(target);
const post=(auth:string,p:object)=>request(app).post(endpoint).set("Authorization",auth).send(p);
const payload=(target:object,p:any,extra:object={})=>({target,guardianId,recipient:email,fingerprint:p.fingerprint,requestKey:randomUUID(),...extra});
beforeAll(async()=>{
 await cleanDatabase();
 a=await seedSchoolContext({schoolCode:"EMA",yearBS});b=await seedSchoolContext({schoolCode:"EMB",yearBS});
 const auth=async (schoolId:string,role:"ACCOUNTANT"|"ADMIN"|"TEACHER"|"PARENT")=>authHeader((await loginAs((await createTestUser(schoolId,role)).email)).token);
 acc=await auth(a.school.id,"ACCOUNTANT");admin=await auth(a.school.id,"ADMIN");other=await auth(b.school.id,"ACCOUNTANT");teacher=await auth(a.school.id,"TEACHER");
 const g=await createTestUser(a.school.id,"PARENT",{email});guardianId=g.id;
 await db.user.update({where:{id:g.id},data:{parentPortalEnabled:true}});
 await db.parentStudent.create({data:{parentId:g.id,studentId:a.student.id,relationship:"GUARDIAN"}});
 parentToken=authHeader((await loginAs(email)).token);
 const h=await createTestUser(b.school.id,"PARENT",{email:"qa-guardian-b@synthetic.test"});otherGuardianId=h.id;
 await db.user.update({where:{id:h.id},data:{parentPortalEnabled:true}});
 await db.parentStudent.create({data:{parentId:h.id,studentId:b.student.id}});
 const c=await createTestFeeCategory(a.school.id,{name:"Tuition"});categoryId=c.id;
 await db.feeStructure.create({data:{academicYearId:a.year.id,gradeId:a.grade.id,feeCategoryId:c.id,frequency:"MONTHLY",amount:1000}});
});
afterAll(async()=>{await cleanDatabase();await disconnectDatabase();jest.restoreAllMocks()});
it("preview, printing, in-app notice and collection never send email",async()=>{
 const p=(await get(acc,notice()).expect(200)).body.data;
 expect(p.document.total).toBe(1000);expect(p.recipients).toEqual([{id:guardianId,email,relationship:"GUARDIAN"}]);expect(p.canSend).toBe(true);
 await request(app).get("/fees/invoice/"+a.student.id).set("Authorization",acc).query({academicYearId:a.year.id,month:"Baisakh",headerOnly:"1"}).expect(200);
 await request(app).post("/parent-portal/management/fee-notices").set("Authorization",acc).send({academicYearId:a.year.id,studentId:a.student.id,month:"Baisakh",requestKey:"manual-email-fixture-notice"}).expect(200);
 expect(deliver).not.toHaveBeenCalled();
 const r=await request(app).post("/fees/payments/bulk").set("Authorization",acc).send({studentId:a.student.id,academicYearId:a.year.id,paymentDate:date,paymentMethod:"CASH",items:[{feeCategoryId:categoryId,paidMonth:"Baisakh",amount:400}]}).expect(201);
 receiptNumber=r.body.data.receiptNumber;
 expect(deliver).not.toHaveBeenCalled();
});
it("denies unauthorized, foreign and forged recipient or stale-document sends",async()=>{
 const p=(await get(acc,receipt()).expect(200)).body.data;
 expect(p.document.total).toBe(400);
 await request(app).get(endpoint).query(receipt()).expect(401);
 await get(parentToken,receipt()).expect(403);await get(teacher,receipt()).expect(403);await get(other,receipt()).expect(404);
 await get(other,notice()).expect(404);
 await post(admin,payload(receipt(),p)).expect(403);await post(teacher,payload(receipt(),p)).expect(403);
 await post(acc,payload(receipt(),p,{guardianId:otherGuardianId})).expect(403);
 await post(acc,payload(receipt(),p,{recipient:"not-linked@synthetic.test"})).expect(403);
 await post(acc,payload(receipt(),p,{fingerprint:"0".repeat(64)})).expect(409);
 await post(acc,payload(receipt(),p,{html:"forged"})).expect(400);
 expect(deliver).not.toHaveBeenCalled();
});
it("sends exactly once on manual confirmation, tracks accepted, and preserves accounting",async()=>{
 const p=(await get(acc,receipt()).expect(200)).body.data;
 const body=payload(receipt(),p);
 const before=await db.feePayment.count(), journals=await db.accountingJournal.count();
 const [x,y]=await Promise.all([post(acc,body),post(acc,body)]);
 expect([x.status,y.status]).toEqual([200,200]);expect(deliver).toHaveBeenCalledTimes(1);
 expect(deliver.mock.calls[0][0]).toBe(email);
 expect(deliver.mock.calls[0][1].html).toContain("Zentara");expect(deliver.mock.calls[0][1].text).toContain("400.00");
 const again=await post(acc,payload(receipt(),p)).expect(200);expect(again.body.data.replayed).toBe(true);
 expect(deliver).toHaveBeenCalledTimes(1);
 const view=(await get(admin,receipt()).expect(200)).body.data;
 expect(view.recipients).toEqual([]);expect(view.canSend).toBe(false);
 expect(view.history).toHaveLength(1);expect(view.history[0]).toMatchObject({status:"ACCEPTED",recipient:email,amount:400});
 expect(await db.feePayment.count()).toBe(before);expect(await db.accountingJournal.count()).toBe(journals);
});
it("uses current outstanding notice, and only sends to the currently linked guardian",async()=>{
 const p=(await get(acc,notice()).expect(200)).body.data;
 expect(p.document.total).toBe(600);
 const rejected=deliver.mockResolvedValueOnce({status:"REJECTED"});
 await post(acc,payload(notice(),p)).expect(200).expect(r=>expect(r.body.data.status).toBe("REJECTED"));
 expect(rejected).toHaveBeenCalledTimes(1);
 await db.parentStudent.deleteMany({where:{parentId:guardianId,studentId:a.student.id}});
 await post(acc,payload(notice(),p)).expect(403);
 await db.parentStudent.create({data:{parentId:guardianId,studentId:a.student.id,relationship:"GUARDIAN"}});
 deliver.mockResolvedValueOnce({status:"UNKNOWN"});
 const body=payload(notice(),p);
 await post(acc,body).expect(200).expect(r=>expect(r.body.data.status).toBe("UNKNOWN"));
 await post(acc,payload(notice(),p)).expect(200).expect(r=>expect(r.body.data.replayed).toBe(true));
 expect(deliver).toHaveBeenCalledTimes(2);
});
it("emails a corrected receipt as net zero without leaking audit reason or actor",async()=>{
 const payment=await db.feePayment.findFirstOrThrow({where:{receiptNumber,academicYear:{schoolId:a.school.id}}});
 await request(app).delete("/fees/payments/"+payment.id).set("Authorization",acc).send({reason:"Internal correction detail only"}).expect(200);
 const p=(await get(acc,receipt()).expect(200)).body.data;
 expect(p.document.total).toBe(0);expect(p.document.title).toBe("Voided fee receipt");
 expect(p.document.lines).toMatchObject([{amount:400},{amount:-400,correction:true}]);
 await post(acc,payload(receipt(),p)).expect(200);
 expect(deliver).toHaveBeenCalledTimes(1);
 expect(deliver.mock.calls[0][1].html).not.toContain("Internal correction detail only");
 expect(deliver.mock.calls[0][1].text).toContain("Net recorded: Rs 0.00");
});
it("blocks expired subscription and limits manual email sends",async()=>{
 const p=(await get(acc,receipt()).expect(200)).body.data;
 const prev=process.env.FEE_DOCUMENT_EMAIL_DAILY_LIMIT;
 process.env.FEE_DOCUMENT_EMAIL_DAILY_LIMIT="0";
 try{
  // A different document avoids the duplicate outcome. Use the next fee month.
  const next={...notice(),month:"Jestha"};
  const n=(await get(acc,next).expect(200)).body.data;
  await post(acc,payload(next,n)).expect(400);
 }finally{if(prev===undefined)delete process.env.FEE_DOCUMENT_EMAIL_DAILY_LIMIT;else process.env.FEE_DOCUMENT_EMAIL_DAILY_LIMIT=prev}
 await db.schoolSubscription.update({where:{schoolId:a.school.id},data:{periodStart:new Date(Date.now()-20*86400000),periodEnd:new Date(Date.now()-10*86400000),graceDays:0}});
 await post(acc,payload(receipt(),p)).expect(403);
 expect(deliver).not.toHaveBeenCalled();
});
it("escapes document markup and omits internal correction reasons and actor",async()=>{
 const p=(await get(admin,receipt()).expect(200)).body.data.document;
 const rendered=renderFeeDocumentEmail({...p,school:{name:"<script>bad</script>"},student:{...p.student,name:"<img src=x>"}});
 expect(rendered.html).not.toContain("<script>");expect(rendered.html).not.toContain("<img src");expect(rendered.html).toContain("&lt;script&gt;");
 expect(rendered.html).toContain("school.zentaralabs.com");expect(rendered.html).toContain("+977 9761154213");expect(rendered.html).not.toContain("mock-provider-id");
});
