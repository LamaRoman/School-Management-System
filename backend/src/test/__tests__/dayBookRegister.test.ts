import request from "supertest";
import { randomUUID } from "node:crypto";
import {app,authHeader,cleanDatabase,createTestUser,disconnectDatabase,fixturePrisma as db,loginAs,seedSchoolContext} from "../helpers";
describe("Unified Day Book register",()=>{
  let own:string,admin:string,other:string,teacher:string,schoolId:string,bankId:string,equityId:string;
  const base="/accounting/day-book/register";
  const dates={from:"2083/08/24",to:"2083/08/25"};
  const read=(auth:string,query:object=dates)=>request(app).get(base).set("Authorization",auth).query(query);
  async function post(date:string,narration:string){
    return (await request(app).post("/accounting/journals").set("Authorization",own).send({kind:"JOURNAL",postingDate:date,narration,requestKey:randomUUID(),lines:[{ledgerId:bankId,debit:"1.25",credit:"0"},{ledgerId:equityId,debit:"0",credit:"1.25"}]}).expect(201)).body.data;
  }
  beforeAll(async()=>{
    await cleanDatabase();
    const a=await seedSchoolContext({schoolCode:"DBA"}), b=await seedSchoolContext({schoolCode:"DBB"});schoolId=a.school.id;
    const accountant=await createTestUser(schoolId,"ACCOUNTANT"),ad=await createTestUser(schoolId,"ADMIN"),otherAccountant=await createTestUser(b.school.id,"ACCOUNTANT"),t=await createTestUser(schoolId,"TEACHER");
    own=authHeader((await loginAs(accountant.email)).token);admin=authHeader((await loginAs(ad.email)).token);other=authHeader((await loginAs(otherAccountant.email)).token);teacher=authHeader((await loginAs(t.email)).token);
    await request(app).post("/accounting/ledgers/starter").set("Authorization",own).expect(201);
    const ledger=(await request(app).get("/accounting/ledgers").set("Authorization",own).expect(200)).body.data;
    bankId=ledger.find((l:any)=>l.name==="Bank").id;equityId=ledger.find((l:any)=>l.name==="Opening Balance Equity").id;
  });
  afterAll(async()=>{await cleanDatabase();await disconnectDatabase();});
  it("orders by posting date using compound cursor even for backdated vouchers, never changes ledger records",async()=>{
    for(let i=0;i<31;i++)await post(i%2?"2083/08/24":"2083/08/25","Synthetic entry "+i);
    const before=await post("2083/08/23","Outside range");
    const backdated=await post("2083/08/24","Backdated special narration");
    const count=await db.accountingJournal.count({where:{schoolId}}),lines=await db.accountingLine.count({where:{schoolId}});
    const first=(await read(own).expect(200)).body.data;
    expect(first.vouchers).toHaveLength(30);expect(first.next).toBeTruthy();
    const last=(await read(own,{...dates,...first.next}).expect(200)).body.data;
    expect(last.vouchers).toHaveLength(2);expect(last.next).toBeNull();
    const all=[...first.vouchers,...last.vouchers];
    expect(new Set(all.map(x=>x.id)).size).toBe(32);
    expect(all.map(x=>[x.postingDate,x.number])).toEqual([...all].sort((a,b)=>b.postingDate.localeCompare(a.postingDate)||b.number-a.number).map(x=>[x.postingDate,x.number]));
    expect(all.some(x=>x.id===before.id)).toBe(false);
    expect(all.find(x=>x.id===backdated.id)).toMatchObject({amount:"1.25",kind:"JOURNAL",items:[],lines:expect.arrayContaining([expect.objectContaining({debit:"1.25",credit:"0"})]),createdBy:{email:expect.any(String)}});
    expect(await db.accountingJournal.count({where:{schoolId}})).toBe(count);
    expect(await db.accountingLine.count({where:{schoolId}})).toBe(lines);
    expect((await read(own,{...dates,search:"backdated special"}).expect(200)).body.data.vouchers.map((v:any)=>v.id)).toEqual([backdated.id]);
    expect((await read(own,{...dates,search:backdated.fiscalRef}).expect(200)).body.data.vouchers.map((v:any)=>v.id)).toEqual([backdated.id]);
    expect((await read(own,{...dates,search:"Bank"}).expect(200)).body.data.vouchers).toHaveLength(30);
    expect((await read(own,{...dates,kind:"PAYMENT"}).expect(200)).body.data.vouchers).toEqual([]);
    expect((await read(own,{...dates,kind:"JOURNAL",search:"Backdated"}).expect(200)).body.data.vouchers).toHaveLength(1);
    // Simulate an old voucher without a fiscal reference, preserving the displayed number.
    await db.accountingJournal.update({where:{id:backdated.id},data:{fiscalRef:null}});
    const legacy="JV-"+String(backdated.number).padStart(6,"0");
    expect((await read(own,{...dates,search:legacy}).expect(200)).body.data.vouchers.map((v:any)=>v.id)).toEqual([backdated.id]);
    const legacyList=await request(app).get("/accounting/journals").set("Authorization",own).expect(200);
    expect(legacyList.body.data.journals[0].id).toBe(backdated.id);
  });
  it("validates dates, cursor, role, tenant and read-only view",async()=>{
    await read(own,{...dates,from:"2083/08/32"}).expect(400);
    await read(own,{from:dates.to,to:dates.from}).expect(400);
    await read(own,{...dates,beforeDate:dates.from}).expect(400);
    await read(own,{...dates,beforeDate:"2083/08/23",beforeNumber:1}).expect(400);
    await read(teacher).expect(403);
    expect((await read(other).expect(200)).body.data.vouchers).toEqual([]);
    expect((await read(admin).expect(200)).body.data.vouchers).toHaveLength(30);
  });
});
