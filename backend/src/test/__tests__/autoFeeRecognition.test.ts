import request from "supertest";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import {app,authHeader,cleanDatabase,createTestFeeCategory,createTestStudent,createTestUser,disconnectDatabase,fixturePrisma as db,loginAs,seedSchoolContext} from "../helpers";
import {runAutomaticFeeRecognition} from "../../modules/fees/accounting/autoFeeRecognition.service";
import {autoRecognitionConfig,msUntilNextRecognitionSweep} from "../../modules/fees/accounting/autoFeeRecognition.config";
import {addDaysBS} from "../../modules/calendar/bsRange.service";
import {todayInNepalBS} from "../../modules/fees/payments/feeReceiptDate.service";

describe("Automatic monthly fee recognition",()=>{
  let a:Awaited<ReturnType<typeof seedSchoolContext>>,b:typeof a,auth:string,otherAuth:string,cat:string,otherCat:string;
  const config={enabled:true,from:"2083/07/01"};
  const oldEnd=addDaysBS("2083/08/01",-1),nextEnd=addDaysBS("2083/09/01",-1);
  const run=(today:string,enabled=true)=>runAutomaticFeeRecognition({today,config:{...config,enabled}});
  const autoJournals=(schoolId=a.school.id)=>db.accountingJournal.findMany({where:{schoolId,narration:{startsWith:"Automatically recognize school fees ·"}},include:{lines:{include:{ledger:true}}},orderBy:{postingDate:"asc"}});
  async function pay(token:string,ctx:typeof a,categoryId:string,studentId:string,months:string[],date:string) {
    return (await request(app).post("/fees/payments/bulk").set("Authorization",token).send({studentId,academicYearId:ctx.year.id,paymentDate:date,paymentMethod:"BANK",requestKey:randomUUID(),items:months.map(paidMonth=>({feeCategoryId:categoryId,amount:100,paidMonth}))}).expect(201)).body.data;
  }
  async function setup(code:string) {
    const ctx=await seedSchoolContext({schoolCode:code,yearBS:"2083"});
    const actor=await createTestUser(ctx.school.id,"ACCOUNTANT");
    const auth=authHeader((await loginAs(actor.email)).token);
    const fee=await createTestFeeCategory(ctx.school.id,{name:"Tuition"});
    await db.feeStructure.create({data:{gradeId:ctx.grade.id,academicYearId:ctx.year.id,feeCategoryId:fee.id,amount:100,frequency:"MONTHLY"}});
    return {ctx,auth,cat:fee.id};
  }
  beforeAll(async()=>{
    await cleanDatabase();
    const x=await setup("AUTOFEEA"),y=await setup("AUTOFEEB");a=x.ctx;auth=x.auth;cat=x.cat;b=y.ctx;otherAuth=y.auth;otherCat=y.cat;
  });
  afterAll(async()=>{await cleanDatabase();await disconnectDatabase()});
  it("fails closed without opt-in/cutoff, schedules once daily Nepal time",()=>{
    expect(autoRecognitionConfig({})).toEqual({enabled:false,from:null});
    expect(autoRecognitionConfig({AUTO_FEE_RECOGNITION_ENABLED:"true",AUTO_FEE_RECOGNITION_START_BS:"2083/99/01"})).toEqual({enabled:false,from:null});
    expect(autoRecognitionConfig({AUTO_FEE_RECOGNITION_ENABLED:"true",AUTO_FEE_RECOGNITION_START_BS:"2083/07/01"})).toEqual(config);
    // 18:25 UTC = next Nepal day 00:10.
    expect(msUntilNextRecognitionSweep(new Date("2026-12-29T18:24:00Z"))).toBe(60000);
    expect(msUntilNextRecognitionSweep(new Date("2026-12-29T18:25:00Z"))).toBe(86400000);
  });
  it("records advance cash immediately, waits until end of the billed month, posts once even under concurrent runs",async()=>{
    const receipt=await pay(auth,a,cat,a.student.id,["Kartik","Mangsir","Poush"],"2083/02/18");
    expect(receipt.totalAmount).toBe(300);
    await pay(auth,a,cat,a.student.id,["Baisakh"],"2083/02/18");
    await pay(otherAuth,b,otherCat,b.student.id,["Kartik"],"2083/02/18");
    await db.school.update({where:{id:b.school.id},data:{isActive:false}});
    expect((await run("2083/08/01",false)).posted).toBe(0);
    expect((await run(oldEnd)).posted).toBe(0);
    const receipts=await db.accountingJournal.count({where:{schoolId:a.school.id,kind:"RECEIPT"}});
    const results=await Promise.all([run("2083/08/01"),run("2083/08/01")]);
    expect(results.reduce((n,r)=>n+r.posted,0)).toBe(1);
    const journals=await autoJournals();
    expect(journals).toHaveLength(1);expect(journals[0].postingDate).toBe(oldEnd);
    expect(journals[0].lines.map(l=>[l.ledger.name,l.debit.toString(),l.credit.toString()])).toEqual([["School Fee Receipts Clearing","100","0"],["Tuition Income","0","100"]]);
    const linked=await db.feePayment.findMany({where:{receiptNumber:receipt.receiptNumber,academicYearId:a.year.id},orderBy:{paidMonth:"asc"}});
    expect(linked.filter(p=>p.recognitionJournalId).map(p=>p.paidMonth)).toEqual(["Kartik"]);
    expect(await db.accountingJournal.count({where:{schoolId:a.school.id,kind:"RECEIPT"}})).toBe(receipts);
    expect(await db.auditLog.count({where:{action:"FEE_INCOME_AUTO_RECOGNIZED",entityId:journals[0].id}})).toBe(1);
    expect(await autoJournals(b.school.id)).toEqual([]);
    const response=await request(app).get("/accounting/fee-recognition").set("Authorization",auth).query({academicYearId:a.year.id,month:"Kartik"}).expect(200);
    expect(response.body.data).toMatchObject({recognized:"100.00",total:"0.00"});
  });
  it("catches up subsequent month, keeps future tuition and pre-cutoff entries untouched",async()=>{
    expect((await run("2083/09/01")).posted).toBe(1);
    const journals=await autoJournals();
    expect(journals.map(j=>j.postingDate)).toEqual([oldEnd,nextEnd]);
    expect(await db.feePayment.findFirst({where:{academicYearId:a.year.id,paidMonth:"Poush"}})).toMatchObject({recognitionJournalId:null});
    expect(await db.feePayment.findFirst({where:{academicYearId:a.year.id,paidMonth:"Baisakh"}})).toMatchObject({recognitionJournalId:null});
    expect((await run("2083/09/01")).posted).toBe(0);
  });
  it("recognizes newly collected late tuition after receipt commit on its actual date, not the historical month",async()=>{
    const late=await createTestStudent(a.section.id,{name:"Late payer",rollNo:17});
    const formerEnabled=process.env.AUTO_FEE_RECOGNITION_ENABLED,formerFrom=process.env.AUTO_FEE_RECOGNITION_START_BS;
    process.env.AUTO_FEE_RECOGNITION_ENABLED="true";process.env.AUTO_FEE_RECOGNITION_START_BS=config.from;
    try{
      const result=await pay(auth,a,cat,late.id,["Kartik"],"2083/09/10");
      const row=await db.feePayment.findFirstOrThrow({where:{academicYearId:a.year.id,receiptNumber:result.receiptNumber}});
      expect(row.recognitionJournalId).toBeTruthy();
      const journal=await db.accountingJournal.findUniqueOrThrow({where:{id:row.recognitionJournalId!}});
      expect(journal.postingDate).toBe("2083/09/10");
      expect(journal.narration).toBe("Automatically recognize school fees · Kartik 2083");
      await request(app).delete("/fees/payments/"+row.id).set("Authorization",auth).expect(200);
      expect(await db.feePayment.findUnique({where:{id:row.id}})).toMatchObject({deletedAt:expect.any(Date)});
      expect((await run(todayInNepalBS())).posted).toBe(0);
    }finally{
      if(formerEnabled===undefined)delete process.env.AUTO_FEE_RECOGNITION_ENABLED;else process.env.AUTO_FEE_RECOGNITION_ENABLED=formerEnabled;
      if(formerFrom===undefined)delete process.env.AUTO_FEE_RECOGNITION_START_BS;else process.env.AUTO_FEE_RECOGNITION_START_BS=formerFrom;
    }
  });
  it("respects suspension and downgrade/read-only when automatic processing runs",async()=>{
    await db.school.update({where:{id:b.school.id},data:{isActive:true}});
    await db.schoolSubscription.update({where:{schoolId:b.school.id},data:{paidPlan:"STANDARD",maxPlanEver:"PRO"}});
    expect((await run("2083/09/15")).posted).toBe(0);
    expect(await autoJournals(b.school.id)).toHaveLength(0);
    await db.schoolSubscription.update({where:{schoolId:b.school.id},data:{paidPlan:"PRO"}});
    expect((await run("2083/09/15")).posted).toBe(1);expect(await autoJournals(b.school.id)).toHaveLength(1);
  });
  it("recognizes late parent payments only after verified approval, not on upload",async()=>{
    const student=await createTestStudent(a.section.id,{name:"Synthetic parent child",rollNo:50});
    const parentUser=await createTestUser(a.school.id,"PARENT");
    await db.user.update({where:{id:parentUser.id},data:{parentPortalEnabled:true}});
    await db.parentStudent.create({data:{parentId:parentUser.id,studentId:student.id}});
    const parent=authHeader((await loginAs(parentUser.email)).token);
    const bytes=await sharp({create:{width:100,height:100,channels:3,background:"white"}}).png().toBuffer();
    const image="data:image/png;base64,"+bytes.toString("base64");
    await db.school.update({where:{id:a.school.id},data:{parentBankQr:image,parentBankLabel:"Synthetic bank"}});
    const previous={enabled:process.env.AUTO_FEE_RECOGNITION_ENABLED,from:process.env.AUTO_FEE_RECOGNITION_START_BS};
    process.env.AUTO_FEE_RECOGNITION_ENABLED="true";process.env.AUTO_FEE_RECOGNITION_START_BS=config.from;
    try {
      const p=await request(app).post("/parent-portal/family/"+student.id+"/proofs").set("Authorization",parent).send({reference:"AUTO-PARENT-QA",amount:100,image}).expect(200);
      expect(await db.feePayment.count({where:{studentId:student.id}})).toBe(0);
      const result=await request(app).post("/parent-portal/management/proofs/"+p.body.data.id+"/review").set("Authorization",auth).send({decision:"ACCEPT",reason:"Synthetic verified receipt",confirmedBankDeposit:true,paymentDate:"2083/09/11",items:[{feeCategoryId:cat,paidMonth:"Kartik",amount:100}]}).expect(200);
      expect(result.body.data.status).toBe("ACCEPTED");
      const row=await db.feePayment.findFirstOrThrow({where:{studentId:student.id}});
      expect(row.recognitionJournalId).toBeTruthy();
      expect(await db.accountingJournal.findUnique({where:{id:row.recognitionJournalId!}})).toMatchObject({postingDate:"2083/09/11",narration:"Automatically recognize school fees · Kartik 2083"});
      expect(await db.feePayment.count({where:{studentId:student.id}})).toBe(1);
    }finally{
      if(previous.enabled===undefined)delete process.env.AUTO_FEE_RECOGNITION_ENABLED;else process.env.AUTO_FEE_RECOGNITION_ENABLED=previous.enabled;
      if(previous.from===undefined)delete process.env.AUTO_FEE_RECOGNITION_START_BS;else process.env.AUTO_FEE_RECOGNITION_START_BS=previous.from;
    }
  });
  it("catches up late payments for old billing periods on their distinct receipt dates",async()=>{
    const student1=await createTestStudent(a.section.id,{rollNo:51}),student2=await createTestStudent(a.section.id,{rollNo:52});
    const one=await pay(auth,a,cat,student1.id,["Baisakh"],"2083/09/07"),two=await pay(auth,a,cat,student2.id,["Baisakh"],"2083/09/08");
    expect((await run("2083/09/15")).posted).toBe(2);
    const rows=await db.feePayment.findMany({where:{academicYearId:a.year.id,receiptNumber:{in:[one.receiptNumber,two.receiptNumber]}},include:{recognitionJournal:true},orderBy:{paymentDate:"asc"}});
    expect(rows.map(x=>x.recognitionJournal?.postingDate)).toEqual(["2083/09/07","2083/09/08"]);
  });
  it("leaves a receipt intact and blocks recognition if it would overdraw clearing on a later day",async()=>{
    const c=await setup("AUTOFEEBLOCK");
    const receipt=await pay(c.auth,c.ctx,c.cat,c.ctx.student.id,["Kartik"],"2083/02/18");
    await request(app).post("/accounting/ledgers/starter").set("Authorization",c.auth).expect(201);
    const ledgers=(await request(app).get("/accounting/ledgers").set("Authorization",c.auth).expect(200)).body.data;
    const clearing=ledgers.find((l:any)=>l.feeRole==="RECEIPTS_CLEARING"),equity=ledgers.find((l:any)=>l.name==="Opening Balance Equity");
    await request(app).post("/accounting/journals").set("Authorization",c.auth).send({kind:"JOURNAL",postingDate:"2083/08/05",requestKey:randomUUID(),narration:"Synthetic clearing adjustment",lines:[{ledgerId:clearing.id,debit:"100",credit:"0"},{ledgerId:equity.id,debit:"0",credit:"100"}]}).expect(201);
    const result=await runAutomaticFeeRecognition({config,today:"2083/09/15",scope:{schoolId:c.ctx.school.id}});
    expect(result).toMatchObject({posted:0,blocked:1});
    expect(await autoJournals(c.ctx.school.id)).toEqual([]);
    const row=await db.feePayment.findFirstOrThrow({where:{academicYearId:c.ctx.year.id,receiptNumber:receipt.receiptNumber}});
    expect(row).toMatchObject({amount:100,deletedAt:null,recognitionJournalId:null});
  });

});
