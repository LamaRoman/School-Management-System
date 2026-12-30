import request from 'supertest';
import { app, fixturePrisma as db, cleanDatabase, disconnectDatabase, createTestSchool, createTestUser, loginAs, authHeader } from '../helpers';
import { getEntitlements, checkSubscriptionAccess, DAY_MS, PLAN_FEATURES } from '../../modules/subscriptions/subscription.policy';
import type { SchoolSubscription } from '@prisma/client';
const d=(offset:number)=>new Date(Date.now()+offset*DAY_MS);
const row=(overrides:Partial<SchoolSubscription>={}):SchoolSubscription=>({schoolId:'synthetic',legacyAccess:false,paidPlan:'BASIC',periodStart:d(-2),periodEnd:d(2),graceDays:7,trialPlan:null,trialStart:null,trialEnd:null,nextPlan:null,nextPeriodStart:null,nextPeriodEnd:null,galleryQuotaMb:null,galleryImageMaxMb:null,staffAttendanceAddon:false,staffAttendanceSeats:0,maxPlanEver:'BASIC',createdAt:d(-2),updatedAt:d(-2),...overrides});

describe('subscription policy',()=>{
  it('missing plan is unassigned, read-only, and never grants paid features',()=>{const x=getEntitlements(null);expect(x.status).toBe('UNASSIGNED');expect(x.features).toEqual([]);expect(x.readableFeatures).toEqual(PLAN_FEATURES.BASIC);expect(checkSubscriptionAccess(x,'POST','/fees/categories','ADMIN')).not.toBeNull();expect(checkSubscriptionAccess(x,'GET','/inventory/catalog','ADMIN')).not.toBeNull();expect(x.galleryQuotaMb).toBe(500)});
  it('retired database flag cannot grant full access or override a paid plan',()=>{const x=getEntitlements(row({legacyAccess:true}));expect(x.status).toBe('ACTIVE');expect(x.plan).toBe('BASIC');expect(x.features).not.toContain('WEBSITE');const unassigned=getEntitlements(row({legacyAccess:true,paidPlan:null,periodStart:null,periodEnd:null}));expect(unassigned.status).toBe('UNASSIGNED');expect(unassigned.readOnly).toBe(true)});
  it('basic has observations and fees but not dedicated accountant or full finance',()=>{const x=getEntitlements(row());expect(x.features).toEqual(['CORE','OBSERVATIONS','BASIC_FEES']);expect(checkSubscriptionAccess(x,'POST','/fees/payments/bulk','ADMIN')).toBeNull();expect(checkSubscriptionAccess(x,'POST','/accounting/journals','ACCOUNTANT')).not.toBeNull();expect(checkSubscriptionAccess(x,'POST','/ACCOUNTING/journals','ADMIN')).not.toBeNull();expect(checkSubscriptionAccess(x,'POST','/observations','TEACHER')).toBeNull()});
  it('trial exact boundary reverts to paid Basic, historical Pro can read but not write',()=>{const end=d(1),x=row({trialPlan:'PRO',trialStart:d(-1),trialEnd:end});expect(getEntitlements(x,new Date(end.getTime()-1)).plan).toBe('PRO');const after=getEntitlements(x,end);expect(after.plan).toBe('BASIC');expect(after.readableFeatures).toContain('ACCOUNTING');expect(checkSubscriptionAccess(after,'GET','/accounting/ledgers','ACCOUNTANT')).toBeNull();expect(checkSubscriptionAccess(after,'POST','/accounting/journals','ACCOUNTANT')).not.toBeNull()});
  it('Standard with 25 days remaining falls back after a 7-day Pro trial with 18 days paid remaining',()=>{const now=new Date('2027-01-01T00:00:00Z');const end=new Date(now.getTime()+25*DAY_MS);const trialEnd=new Date(now.getTime()+7*DAY_MS);const x=row({paidPlan:'STANDARD',periodStart:now,periodEnd:end,trialPlan:'PRO',trialStart:now,trialEnd});expect(getEntitlements(x,now).plan).toBe('PRO');const fallback=getEntitlements(x,trialEnd);expect(fallback.plan).toBe('STANDARD');expect(fallback.periodEnd?.getTime()).toBe(end.getTime());expect((fallback.periodEnd!.getTime()-trialEnd.getTime())/DAY_MS).toBe(18)});
  it.each(['STANDARD','PRO'] as const)('%s grace expiry leaves old records read-only and preserves plan history',(paidPlan)=>{const end=new Date('2027-01-01T00:00:00Z');const x=row({paidPlan,periodStart:new Date(end.getTime()-30*DAY_MS),periodEnd:end,graceDays:7});const after=getEntitlements(x,new Date(end.getTime()+7*DAY_MS));expect(after.status).toBe('EXPIRED');expect(after.plan).toBe(paidPlan);expect(checkSubscriptionAccess(after,'POST','/fees/payments/bulk','ACCOUNTANT')).not.toBeNull();expect(checkSubscriptionAccess(after,'GET','/reports/term/a/b','TEACHER')).toBeNull()});
  it('paid end opens grace and grace end is exactly read-only',()=>{const end=d(1),x=row({periodEnd:end});expect(getEntitlements(x,end).status).toBe('GRACE');const after=getEntitlements(x,new Date(end.getTime()+7*DAY_MS));expect(after.readOnly).toBe(true);expect(checkSubscriptionAccess(after,'POST','/marks','TEACHER')).not.toBeNull();expect(checkSubscriptionAccess(after,'GET','/reports/term/a/b','TEACHER')).toBeNull();expect(checkSubscriptionAccess(after,'POST','/auth/change-password','TEACHER')).toBeNull()});
  it('schedules paid plan without cron and does not grant before boundary',()=>{const end=d(2),x=row({periodEnd:end,nextPlan:'STANDARD',nextPeriodStart:end,nextPeriodEnd:d(32)});expect(getEntitlements(x,new Date(end.getTime()-1)).plan).toBe('BASIC');expect(getEntitlements(x,end).plan).toBe('STANDARD')});
  it('scheduled same-tier renewal leaves the old paid period intact and starts exactly at its end',()=>{const end=d(2),start=d(-28),nextEnd=d(32),x=row({paidPlan:'STANDARD',periodStart:start,periodEnd:end,nextPlan:'STANDARD',nextPeriodStart:end,nextPeriodEnd:nextEnd});const before=getEntitlements(x,new Date(end.getTime()-1));expect(before.periodStart).toEqual(start);expect(before.periodEnd).toEqual(end);expect(before.nextPlan).toBe('STANDARD');const after=getEntitlements(x,end);expect(after.status).toBe('ACTIVE');expect(after.periodStart).toEqual(end);expect(after.periodEnd).toEqual(nextEnd);expect(after.nextPlan).toBeNull()});
  it('trial-only expiry returns read-only and preserves previous data',()=>{const end=d(1),x=row({paidPlan:null,periodStart:null,periodEnd:null,trialPlan:'STANDARD',trialStart:d(-1),trialEnd:end});expect(getEntitlements(x,end).status).toBe('EXPIRED');expect(getEntitlements(x,end).readableFeatures).toContain('ACCOUNTANT')});

 it('trial overlay does not pause an expiring paid base or add a fresh grace period',()=>{
   const start=new Date('2027-01-01T00:00:00Z'),baseEnd=new Date(start.getTime()+2*DAY_MS),trialEnd=new Date(start.getTime()+7*DAY_MS);
   const fixture=row({paidPlan:'STANDARD',periodStart:new Date(start.getTime()-30*DAY_MS),periodEnd:baseEnd,trialPlan:'PRO',trialStart:start,trialEnd,graceDays:7});
   expect(getEntitlements(fixture,new Date(trialEnd.getTime()-1)).plan).toBe('PRO');
   const after=getEntitlements(fixture,trialEnd);expect(after.plan).toBe('STANDARD');expect(after.status).toBe('GRACE');expect(after.graceEnd!.getTime()-trialEnd.getTime()).toBe(2*DAY_MS);
   const expired=getEntitlements(fixture,new Date(start.getTime()+9*DAY_MS));expect(expired.status).toBe('EXPIRED');expect(expired.readOnly).toBe(true);expect(expired.features).toEqual([]);
 });
 it('media and staff add-on can be configured on paid plans, expire without deletion',()=>{const x=row({galleryQuotaMb:350,galleryImageMaxMb:3,staffAttendanceAddon:true,staffAttendanceSeats:29});const a=getEntitlements(x);expect(a.galleryQuotaMb).toBe(350);expect(a.galleryImageMaxMb).toBe(3);expect(a.staffAttendanceAddon).toBe(true);expect(getEntitlements(x,d(20)).staffAttendanceAddon).toBe(false)});
});

describe('subscription API and tenant boundaries',()=>{
 let sa:string,admin:string,otherAdmin:string,acc:string,teacher:string,schoolId:string,otherId:string;
 const update=(data:object)=>request(app).put(`/super-admin/schools/${schoolId}/subscription`).set('Authorization',sa).send({reason:'Synthetic QA',...data});
 beforeAll(async()=>{await cleanDatabase();const superAdmin=await createTestUser(null,'SUPER_ADMIN');sa=authHeader((await loginAs(superAdmin.email)).token);const school=await createTestSchool({code:'SUBQ',withoutSubscription:true});schoolId=school.id;const other=await createTestSchool({code:'SUBX',withoutSubscription:true});otherId=other.id;const u=await createTestUser(schoolId,'ADMIN');const o=await createTestUser(otherId,'ADMIN');const c=await createTestUser(schoolId,'ACCOUNTANT');admin=authHeader((await loginAs(u.email)).token);otherAdmin=authHeader((await loginAs(o.email)).token);acc=authHeader((await loginAs(c.email)).token);const t=await createTestUser(schoolId,'TEACHER');teacher=authHeader((await loginAs(t.email)).token);});
 afterAll(async()=>{await cleanDatabase();await disconnectDatabase()});
 it('unassigned school status and Super Admin only plan configuration',async()=>{
  const x=await request(app).get('/school/subscription').set('Authorization',admin).expect(200);expect(x.body.data.status).toBe('UNASSIGNED');
  await request(app).get('/super-admin/subscriptions/config').set('Authorization',admin).expect(403);const configs=await request(app).get('/super-admin/subscriptions/config').set('Authorization',sa).expect(200);expect(configs.body.data.find((x:any)=>x.plan==='PRO').galleryQuotaMb).toBe(500);
  await request(app).get(`/super-admin/schools/${otherId}/subscription`).set('Authorization',admin).expect(403);
 });
 it('set Basic immediately restricts same existing tokens, permits essential admin fee setup',async()=>{
  await update({action:'set_plan',plan:'BASIC',startAt:d(-1),endAt:d(30),graceDays:7,amount:1500,reference:'SYNTHETIC-ONLY'}).expect(200);
  const x=await request(app).get('/school/subscription').set('Authorization',admin).expect(200);expect(x.body.data.plan).toBe('BASIC');expect(x.body.data.features).toContain('OBSERVATIONS');
  await request(app).post('/fees/categories').set('Authorization',admin).send({name:'QA Basic Tuition'}).expect(201);
  await request(app).post('/fees/categories').set('Authorization',acc).send({name:'Blocked Accountant'}).expect(403);
  await request(app).post('/accounting/ledgers/starter').set('Authorization',acc).send({}).expect(403);
  await request(app).post('/inventory/groups').set('Authorization',acc).send({name:'Blocked Stock'}).expect(403);
  const foreign=await request(app).get('/school/subscription').set('Authorization',otherAdmin).expect(200);expect(foreign.body.data.status).toBe('UNASSIGNED');
  const trial=await request(app).put(`/super-admin/schools/${otherId}/subscription`).set('Authorization',sa).send({action:'grant_trial',plan:'STANDARD',durationDays:3,reason:'Synthetic missing-row trial'}).expect(200);
  expect(trial.body.data.entitlements.status).toBe('TRIAL');
  expect(trial.body.data.entitlements.features).toEqual(PLAN_FEATURES.STANDARD);
 });
 it('grant trial, adjust duration, end trial and audit changes',async()=>{
  const r=await update({action:'grant_trial',plan:'PRO',durationDays:10}).expect(200);expect(r.body.data.entitlements.status).toBe('TRIAL');const end=new Date(r.body.data.subscription.trialEnd);
  const extended=await update({action:'extend_trial',durationDays:3}).expect(200);expect(new Date(extended.body.data.subscription.trialEnd).getTime()).toBe(end.getTime()+3*DAY_MS);
  const shorter=await update({action:'shorten_trial',durationDays:2}).expect(200);expect(new Date(shorter.body.data.subscription.trialEnd).getTime()).toBe(end.getTime()+DAY_MS);
  await request(app).post('/inventory/groups').set('Authorization',acc).send({name:'Trial Stock'}).expect(201);
  await update({action:'end_trial'}).expect(200);
  await request(app).get('/inventory/catalog').set('Authorization',acc).expect(200);
  await request(app).post('/inventory/groups').set('Authorization',acc).send({name:'Blocked Stock 2'}).expect(403);
  const detail=await request(app).get(`/super-admin/schools/${schoolId}/subscription`).set('Authorization',sa).expect(200);expect(detail.body.data.events.map((e:any)=>e.action)).toEqual(expect.arrayContaining(['set_plan','grant_trial','extend_trial','shorten_trial','end_trial']));
 });
 it('expires without deleting data, renewal restores access, quota and add-on configurable',async()=>{
  await db.schoolSubscription.update({where:{schoolId},data:{periodStart:d(-40),periodEnd:d(-8)}});
  await request(app).post('/fees/categories').set('Authorization',admin).send({name:'Expired Fee'}).expect(403);
  const read=await request(app).get('/fees/categories').set('Authorization',admin).expect(200);expect(read.body.data.some((x:any)=>x.name==='QA Basic Tuition')).toBe(true);
  await update({action:'renew',plan:'BASIC',startAt:d(0),endAt:d(30),amount:1500}).expect(200);
  await update({action:'set_quota',galleryQuotaMb:375,galleryImageMaxMb:3}).expect(200);
  await update({action:'set_staff_addon',staffAttendanceAddon:true,staffAttendanceSeats:30}).expect(200);
  const x=await request(app).get('/school/subscription').set('Authorization',admin).expect(200);expect(x.body.data.galleryQuotaMb).toBe(375);expect(x.body.data.galleryImageMaxMb).toBe(3);expect(x.body.data.staffAttendanceSeats).toBe(30);expect(x.body.data.staffAttendanceAddon).toBe(true);
  await request(app).post('/fees/categories').set('Authorization',admin).send({name:'Renewed Fee'}).expect(201);
 });
 it('scheduled change and cancellation preserve base paid end date',async()=>{
  const detail=await request(app).get(`/super-admin/schools/${schoolId}/subscription`).set('Authorization',sa).expect(200);const end=new Date(detail.body.data.entitlements.periodEnd);
  const scheduled=await update({action:'schedule_plan',plan:'STANDARD',startAt:end,endAt:new Date(end.getTime()+30*DAY_MS)}).expect(200);expect(scheduled.body.data.entitlements.plan).toBe('BASIC');expect(scheduled.body.data.entitlements.nextPlan).toBe('STANDARD');await update({action:'cancel_scheduled'}).expect(200);
 });
 it('same paid tier renewal before expiry and within original grace anchors to original expiry',async()=>{
  for(const offset of [2,-3]){
   const start=d(-32),oldEnd=d(offset),end=new Date(oldEnd.getTime()+30*DAY_MS);
   await db.schoolSubscription.update({where:{schoolId},data:{paidPlan:'STANDARD',periodStart:start,periodEnd:oldEnd,graceDays:7,trialPlan:null,trialStart:null,trialEnd:null}});
   await update({action:'renew',plan:'STANDARD',startAt:d(0),endAt:end,amount:2500}).expect(400);
   const r=await update({action:'renew',plan:'STANDARD',startAt:oldEnd,endAt:end,amount:2500}).expect(200);
   expect(new Date(r.body.data.subscription.periodStart).getTime()).toBe(start.getTime());expect(new Date(r.body.data.subscription.periodEnd).getTime()).toBe(end.getTime());
  }
 });
 it('same-plan renewal after grace uses recorded activation; refuses retroactive grace billing',async()=>{
  const oldEnd=d(-10),graceEnd=new Date(oldEnd.getTime()+7*DAY_MS),activation=d(-1);
  await db.schoolSubscription.update({where:{schoolId},data:{paidPlan:'STANDARD',periodStart:d(-40),periodEnd:oldEnd,graceDays:7}});
  await update({action:'renew',plan:'STANDARD',startAt:new Date(graceEnd.getTime()-1),endAt:d(25)}).expect(400);
  const r=await update({action:'renew',plan:'STANDARD',startAt:activation,endAt:d(29)}).expect(200);
  expect(new Date(r.body.data.subscription.periodStart).getTime()).toBe(activation.getTime());
 });
 it.each(['set_plan','renew'] as const)('trial purchase via %s starts actual activation and clears overlay',async(action)=>{
  // Check both mutations on an active different-tier paid base.
  await db.schoolSubscription.update({where:{schoolId},data:{paidPlan:'STANDARD',periodStart:d(-20),periodEnd:d(2),graceDays:7,trialPlan:'PRO',trialStart:d(-3),trialEnd:d(4)}});
  await update({action,plan:'PRO',startAt:d(-3),endAt:d(27)}).expect(400);
  const activation=d(0),r=await update({action,plan:'PRO',startAt:activation,endAt:d(30)}).expect(200);
  expect(r.body.data.entitlements.status).toBe('ACTIVE');expect(r.body.data.entitlements.plan).toBe('PRO');expect(r.body.data.subscription.trialPlan).toBeNull();
  expect(new Date(r.body.data.subscription.periodStart).getTime()).toBe(activation.getTime());
 });
 it('purchase after a completed trial starts later activation and never bills trial days',async()=>{
  await db.schoolSubscription.update({where:{schoolId},data:{paidPlan:'BASIC',periodStart:d(-20),periodEnd:d(-2),graceDays:7,trialPlan:'STANDARD',trialStart:d(-10),trialEnd:d(-3)}});
  await update({action:'renew',plan:'STANDARD',startAt:d(-8),endAt:d(22)}).expect(400);
  const activation=d(-1),r=await update({action:'renew',plan:'STANDARD',startAt:activation,endAt:d(29)}).expect(200);
  expect(r.body.data.subscription.trialPlan).toBeNull();expect(new Date(r.body.data.subscription.periodStart).getTime()).toBe(activation.getTime());
 });
 it('only ADMIN receives plan catalog/metadata; teachers and accountants get neutral feature-only access',async()=>{
  const catalog=await request(app).get('/school/subscription').set('Authorization',admin).expect(200);
  expect(catalog.body.data.planCatalog.map((x:any)=>x.plan)).toEqual(expect.arrayContaining(['BASIC','STANDARD','PRO']));
  for(const token of [teacher,acc]){
   const res=await request(app).get('/school/subscription').set('Authorization',token).expect(200);
   expect(Object.keys(res.body.data).sort()).toEqual(['features','plan','readOnly','readableFeatures','status'].sort());expect(res.body.data.plan).toBeNull();expect(res.body.data.status).toBe('ACTIVE');
   await request(app).get('/super-admin/subscriptions/config').set('Authorization',token).expect(403);
  }
 });

});
