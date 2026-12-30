import request from "supertest";
import { app,fixturePrisma as db,prisma,cleanDatabase,disconnectDatabase,createTestUser,createTestStudent,createTestFeeCategory,seedSchoolContext,loginAs,authHeader } from "../helpers";
import { todayInNepalBS } from "../../modules/fees/payments/feeReceiptDate.service";
import { inSchoolTransaction } from "../../modules/schools/schoolTransaction";
import { purge } from "../../modules/schools/schoolDeletion.repository";

describe("private parent fee notice delivery",()=>{
 const endpoint="/parent-portal/management/fee-notices";
 let a:Awaited<ReturnType<typeof seedSchoolContext>>,b:typeof a,acc:string,otherAcc:string,admin:string,parent:string,otherParent:string,parentId:string,otherParentId:string,siblingId:string,unlinkedId:string,categoryId:string;
 const date=todayInNepalBS(),yearBS=date.slice(0,4);
 const payload=(extra:object={})=>({academicYearId:a.year.id,studentId:a.student.id,month:"Baisakh",dueDate:date,requestKey:"synthetic-test-001",...extra});
 const post=(token:string,body:object)=>request(app).post(endpoint).set("Authorization",token).send(body);
 const get=(token:string,path:string)=>request(app).get(path).set("Authorization",token);
 const history=()=>get(acc,endpoint+"?academicYearId="+a.year.id);
 async function makeParent(schoolId:string,children:string[],email:string) {
  const user=await createTestUser(schoolId,"PARENT",{email});
  await db.user.update({where:{id:user.id},data:{parentPortalEnabled:true}});
  await db.parentStudent.createMany({data:children.map(studentId=>({parentId:user.id,studentId}))});
  return {id:user.id,token:authHeader((await loginAs(user.email)).token)};
 }
 beforeAll(async()=>{
  await cleanDatabase();
  a=await seedSchoolContext({schoolCode:"PFNA",yearBS});b=await seedSchoolContext({schoolCode:"PFNB",yearBS});
  const aa=await createTestUser(a.school.id,"ACCOUNTANT"),bb=await createTestUser(b.school.id,"ACCOUNTANT"),ad=await createTestUser(a.school.id,"ADMIN");
  acc=authHeader((await loginAs(aa.email)).token);otherAcc=authHeader((await loginAs(bb.email)).token);admin=authHeader((await loginAs(ad.email)).token);
  siblingId=(await createTestStudent(a.section.id,{name:"Sibling",rollNo:2})).id;unlinkedId=(await createTestStudent(a.section.id,{name:"Unlinked",rollNo:3})).id;
  const p=await makeParent(a.school.id,[a.student.id,siblingId],"family-a@synthetic.test"); parent=p.token;parentId=p.id;
  const q=await makeParent(b.school.id,[b.student.id],"family-b@synthetic.test");otherParent=q.token;otherParentId=q.id;
  const category=await createTestFeeCategory(a.school.id,{name:"Tuition"});categoryId=category.id;
  await db.feeStructure.create({data:{academicYearId:a.year.id,gradeId:a.grade.id,feeCategoryId:categoryId,frequency:"MONTHLY",amount:100}});
 });
 afterAll(async()=>{await cleanDatabase();await disconnectDatabase()});
 it("rejects cross-school, wrong year, wrong role and invalid dates",async()=>{
   await post(otherAcc,payload()).expect(404);await post(admin,payload()).expect(403);await post(parent,payload()).expect(403);
   await post(acc,payload({studentId:b.student.id})).expect(404);
   await post(acc,payload({dueDate:"20/55/88"})).expect(400);
   await get(otherAcc,endpoint+"?academicYearId="+a.year.id).expect(404);
   await get(parent,endpoint+"?academicYearId="+a.year.id).expect(403);
 });
 it("paper notice data is current, school-branded, lightweight and independent of sending",async()=>{
   const prior=await db.feeNotice.count(),payments=await db.feePayment.count();
   const query="?academicYearId="+a.year.id+"&month=Baisakh&headerOnly=1";
   const single=(await get(acc,"/fees/invoice/"+a.student.id+query).expect(200)).body.data;
   expect(single.grandTotal).toBe(100);expect(single.school.name).toBe(a.school.name);
   expect(Object.keys(single.school).sort()).toEqual(["address","name","nameNp","phone"]);
   const bulk=(await get(acc,"/fees/invoices-bulk"+query+"&sectionId="+a.section.id).expect(200)).body.data;
   expect(bulk).toHaveLength(3);expect(bulk.every((n:any)=>n.school.name===a.school.name&&n.grandTotal===100)).toBe(true);
   expect(await db.feeNotice.count()).toBe(prior);expect(await db.feePayment.count()).toBe(payments);
   expect((await history().expect(200)).body.data.rows).toHaveLength(0);
 });
 it("sends once per recipient, records what was sent, skips unlinked, and never charges fees",async()=>{
   const prior=await db.feePayment.count();
   const [x,y]=await Promise.all([post(acc,payload()),post(acc,payload())]);
   expect([x.status,y.status]).toEqual([200,200]);expect([x.body.data.replayed,y.body.data.replayed].sort()).toEqual([false,true]);
   expect(await db.feePayment.count()).toBe(prior);
   await post(acc,payload({studentId:siblingId})).expect(409);
   const list=(await history().expect(200)).body.data.rows;
   expect(list).toHaveLength(1);expect(list[0].recipient).toBe("family-a@synthetic.test");
   expect(list[0].snapshot).toMatchObject({month:"Baisakh",amount:100,dueDate:date,student:{className:a.grade.name,section:a.section.name}});
   const family=await get(parent,"/parent-portal/family/"+a.student.id).expect(200);expect(family.body.data.feeNotices).toHaveLength(1);
   expect(family.body.data.feeNotices[0]).not.toHaveProperty("recipient");
   expect((await get(parent,"/parent-portal/family/"+siblingId).expect(200)).body.data.feeNotices).toEqual([]);
   expect((await get(otherParent,"/parent-portal/family/"+b.student.id).expect(200)).body.data.feeNotices).toEqual([]);
   await get(otherParent,"/parent-portal/family/"+a.student.id).expect(404);
   const bulk=await post(acc,{academicYearId:a.year.id,sectionId:a.section.id,month:"Baisakh",requestKey:"synthetic-bulk-001"}).expect(200);
   expect(bulk.body.data).toMatchObject({sent:2,unlinked:1,settled:0});
   expect(await db.feePayment.count()).toBe(prior);
 });
 it("payments update live balance but do not rewrite sent amount; skips settled child",async()=>{
   await request(app).post("/fees/payments/bulk").set("Authorization",acc).send({studentId:a.student.id,academicYearId:a.year.id,paymentDate:date,paymentMethod:"CASH",items:[{feeCategoryId:categoryId,paidMonth:"Baisakh",amount:100}]}).expect(201);
   const data=(await get(parent,"/parent-portal/family/"+a.student.id).expect(200)).body.data;
   expect(data.ledger.monthGrid[0].totalPaid).toBe(100);
   expect(data.feeNotices.every((n:any)=>n.snapshot.amount===100)).toBe(true);
   expect((await post(acc,payload({requestKey:"synthetic-settled-01"})).expect(200)).body.data).toMatchObject({sent:0,settled:1});
   const backup=await get(acc,"/accountant-reports/academic-year-backup?academicYearId="+a.year.id).expect(200);
   expect(backup.body.data.sheets.find((s:any)=>s.name==="Sent fee notices").rows).toHaveLength(3);
 });
 it("revoking a link immediately hides private history; relinking another parent does not transfer it",async()=>{
   await db.parentStudent.deleteMany({where:{parentId,studentId:a.student.id}});
   await get(parent,"/parent-portal/family/"+a.student.id).expect(404);
   const newer=await makeParent(a.school.id,[a.student.id],"new-parent@synthetic.test");
   expect((await get(newer.token,"/parent-portal/family/"+a.student.id).expect(200)).body.data.feeNotices).toEqual([]);
   expect((await history().expect(200)).body.data.rows).toHaveLength(3);
 });
 it("restricted database denies unscoped and cross-tenant access and ordinary deletion",async()=>{
   if(process.env.TEST_FEE_NOTICE_RLS!=="1")return;
   expect(await prisma.$queryRaw`SELECT id FROM parent_fee_notice_deliveries`).toEqual([]);
   expect(await inSchoolTransaction(b.school.id,tx=>tx.$queryRaw`SELECT id FROM parent_fee_notice_deliveries`)).toEqual([]);
   await expect(inSchoolTransaction(a.school.id,tx=>tx.$executeRaw`DELETE FROM parent_fee_notice_deliveries WHERE school_id=${a.school.id}`)).rejects.toThrow();
 });
 it("purges only the scheduled school and its sent history",async()=>{
   await db.school.update({where:{id:a.school.id},data:{isActive:false,deleteAfter:new Date(Date.now()-1000)}});
   expect(await purge(a.school.id,new Date())).toBe(true);
   expect(await db.$queryRaw`SELECT id FROM parent_fee_notice_deliveries WHERE school_id=${a.school.id}`).toEqual([]);
   expect(await db.school.findUnique({where:{id:b.school.id}})).not.toBeNull();
 });
});
