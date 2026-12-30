import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEATURES, parseEntitlement, canReadFeature, canReadWorkspace, canWriteFeature, canCollectFees,
  nextEntitlementBoundary, entitlementEnd, planLabel, type Entitlement,
} from './subscription.ts';

const basicFeatures = ['CORE', 'OBSERVATIONS', 'BASIC_FEES'];
const standardFeatures = [...basicFeatures, 'EXAM_SEATING', 'CERTIFICATES', 'ACCOUNTANT', 'ADVANCED_FEES', 'ANALYTICS', 'PARENT_PORTAL'];
const basic: Entitlement = { plan: 'BASIC', status: 'ACTIVE', readOnly: false, features: basicFeatures, readableFeatures: basicFeatures };
const standard: Entitlement = { ...basic, plan: 'STANDARD', features: standardFeatures, readableFeatures: standardFeatures };
const pro: Entitlement = { ...basic, plan: 'PRO', features: [...FEATURES], readableFeatures: [...FEATURES] };
const legacy: Entitlement = { ...pro, plan: 'LEGACY', status: 'LEGACY' };

test('Basic includes observation grading and core teachers can write, but not premium modules', () => {
  assert(canReadWorkspace(basic, 'TEACHER'));
  assert(canWriteFeature(basic, true, 'CORE'));
  assert(canWriteFeature(basic, true, 'OBSERVATIONS'));
  assert(!canReadFeature(basic, 'ADVANCED_FEES'));
  assert(!canWriteFeature(basic, true, 'ACCOUNTING'));
  assert(!canReadWorkspace(basic, 'ACCOUNTANT'));
});

test('Standard and Pro unlock accountant workspace; Legacy stays fully usable', () => {
  for (const plan of [standard, pro, legacy]) {
    assert(canReadWorkspace(plan, 'ACCOUNTANT'));
    assert(canCollectFees(plan, true, 'ACCOUNTANT'));
    assert(!canCollectFees(plan, true, 'ADMIN')); // preserve fee overview-only admin role
  }
  assert(!canReadFeature(standard, 'WEBSITE'));
  assert(canReadFeature(pro, 'WEBSITE'));
  assert(canWriteFeature(legacy, true, 'OBSERVATIONS'));
});

test('Basic administrator may collect fees but teacher and downgraded accountant cannot', () => {
  assert(canCollectFees(basic, true, 'ADMIN'));
  assert(!canCollectFees(basic, true, 'TEACHER'));
  const downgraded = { ...basic, readableFeatures: [...FEATURES] };
  assert(canReadWorkspace(downgraded, 'ACCOUNTANT'));
  assert(canReadFeature(downgraded, 'ADVANCED_FEES'));
  assert(!canWriteFeature(downgraded, true, 'ADVANCED_FEES'));
  assert(!canCollectFees(downgraded, true, 'ACCOUNTANT'));
  assert(canCollectFees(downgraded, true, 'ADMIN'));
});

test('expired and unassigned subscriptions cannot write even with old features', () => {
  const expired: Entitlement = { ...pro, status: 'EXPIRED', readOnly: true, features: [], readableFeatures: [...FEATURES] };
  assert(canReadFeature(expired, 'CORE'));
  assert(canReadWorkspace(expired, 'ACCOUNTANT'));
  for (const f of FEATURES) assert(!canWriteFeature(expired, true, f));
  assert(!canCollectFees(expired, true, 'ACCOUNTANT'));
  assert(!canCollectFees({ ...basic, status: 'UNASSIGNED' }, true, 'ADMIN'));
  assert(!canWriteFeature({ ...pro, status: 'EXPIRED', readOnly: false }, true, 'CORE'));
});

test('network pending/failed refresh retains previous reading but pauses all mutation', () => {
  assert(canReadFeature(pro, 'CORE'));
  assert(!canWriteFeature(pro, false, 'CORE'));
  assert(!canCollectFees(pro, false, 'ACCOUNTANT'));
  assert(!canCollectFees(basic, false, 'ADMIN'));
  assert(!canReadFeature(null, 'CORE'));
  assert(!canWriteFeature(null, true, 'CORE'));
});

test('grace and trial remain writable only when current features allow', () => {
  const grace: Entitlement = { ...standard, status: 'GRACE', graceEnd: '2027-01-07T00:00:00Z' };
  const trial: Entitlement = { ...pro, status: 'TRIAL', paidPlan: 'BASIC', trialEnd: '2027-01-02T00:00:00Z' };
  assert(canCollectFees(grace, true, 'ACCOUNTANT'));
  assert(canWriteFeature(trial, true, 'ACCOUNTING'));
  assert.equal(entitlementEnd(grace), grace.graceEnd);
  assert.equal(entitlementEnd(trial), trial.trialEnd);
  assert.equal(planLabel(trial.plan), 'Pro');
});

test('known future entitlement changes refresh at earliest boundary', () => {
  const now = Date.parse('2026-12-29T00:00:00Z');
  const plan: Entitlement = { ...standard, periodStart: '2026-12-20T00:00:00Z', periodEnd: '2027-01-10T00:00:00Z', graceEnd: '2027-01-17T00:00:00Z', trialStart: '2026-12-28T00:00:00Z', trialEnd: '2027-01-02T00:00:00Z', nextPeriodStart: '2027-01-10T00:00:00Z' };
  assert.equal(nextEntitlementBoundary(plan, now), Date.parse(plan.trialEnd!));
  assert.equal(nextEntitlementBoundary(plan, Date.parse('2027-01-02T00:00:00Z')), Date.parse(plan.periodEnd!));
  assert.equal(nextEntitlementBoundary(null, now), null);
});

test('malformed entitlement is rejected; no implicit permissive Legacy fallback', () => {
  assert.throws(() => parseEntitlement(null));
  assert.throws(() => parseEntitlement({ plan: 'PRO' }));
  assert.throws(() => parseEntitlement({ ...basic, readOnly: 'false' }));
  assert.throws(() => parseEntitlement({ ...basic, features: null }));
  assert.throws(() => parseEntitlement({ ...basic, readableFeatures: 'CORE' }));
  assert.deepEqual(parseEntitlement(basic), basic);
  const { readableFeatures: _unused, ...oldResponse } = basic;
  assert.deepEqual(parseEntitlement(oldResponse).readableFeatures, basic.features);
});

test('Parent workspace requires Standard or historical access, never grants fee collection authority',()=>{
  assert(!canReadWorkspace(basic,'PARENT'));
  assert(canReadWorkspace(standard,'PARENT'));
  assert(canWriteFeature(standard,true,'PARENT_PORTAL'));
  assert(!canCollectFees(standard,true,'PARENT'));
  const downgraded={...basic,readableFeatures:[...FEATURES]};
  assert(canReadWorkspace(downgraded,'PARENT'));
  assert(!canWriteFeature(downgraded,true,'PARENT_PORTAL'));
});

test("Neutral redacted staff and parent responses continue to gate features without billing metadata",()=>{
 const redacted=parseEntitlement({plan:null,status:"ACTIVE",readOnly:false,features:standardFeatures,readableFeatures:standardFeatures});
 assert(canWriteFeature(redacted,true,"CORE"));assert(canCollectFees(redacted,true,"ACCOUNTANT"));assert(canWriteFeature(redacted,true,"PARENT_PORTAL"));
 assert(!canCollectFees(redacted,true,"ADMIN"));assert(!canWriteFeature({...redacted,status:"EXPIRED",readOnly:true},true,"CORE"));
 assert.equal(nextEntitlementBoundary(redacted),null);
});
test("Only school admin may view plan details and comparison",async()=>{
 const {canViewPlanDetails,PLAN_COMPARISON}=await import("./subscription.ts");
 assert(canViewPlanDetails("ADMIN"));
 for(const role of ["TEACHER","ACCOUNTANT","PARENT"] as const) assert(!canViewPlanDetails(role));
 assert.deepEqual(PLAN_COMPARISON.map(p=>p.plan),["BASIC","STANDARD","PRO"]);
});
test("Mobile admin dashboard does not show normal active subscription, alert only within seven days, grace or expired",async()=>{
 const {subscriptionAlert}=await import("./subscription.ts");
 const now=Date.parse("2027-01-01T00:00:00Z"),iso=(d:number)=>new Date(now+d*86400000).toISOString();
 const base:Entitlement={...standard,paidPlan:"STANDARD",periodStart:iso(-20),periodEnd:iso(30),graceEnd:iso(37)};
 assert.equal(subscriptionAlert(base,now),null);
 assert.equal(subscriptionAlert({...base,periodEnd:iso(7),graceEnd:iso(14)},now)?.kind,"payment");
 assert.equal(subscriptionAlert({...base,periodEnd:iso(7.001)},now),null);
 assert.equal(subscriptionAlert({...base,periodEnd:iso(3),graceEnd:iso(10),nextPlan:"STANDARD",nextPeriodStart:iso(3),nextPeriodEnd:iso(33)},now),null);
 assert.equal(subscriptionAlert({...base,status:"TRIAL",trialPlan:"PRO",plan:"PRO",trialEnd:iso(5)},now)?.kind,"trial");
 assert.equal(subscriptionAlert({...base,status:"TRIAL",trialPlan:"PRO",plan:"PRO",trialEnd:iso(9)},now),null);
 assert.equal(subscriptionAlert({...base,status:"GRACE",periodEnd:iso(-1),graceEnd:iso(6)},now)?.kind,"grace");
 assert.equal(subscriptionAlert({...base,status:"EXPIRED",readOnly:true},now)?.tone,"red");
 assert.equal(subscriptionAlert({...base,status:"UNASSIGNED",readOnly:true},now)?.tone,"red");
 assert.equal(subscriptionAlert(legacy,now),null);
});

test("mobile comparison lists only additional tier features and the web-only Excel backup", async () => {
  const {PLAN_COMPARISON,planComparisonInheritance}=await import("./subscription.ts");
  assert.equal(planComparisonInheritance("BASIC"),null);
  assert.equal(planComparisonInheritance("STANDARD"),"Everything in Basic, plus:");
  assert.equal(planComparisonInheritance("PRO"),"Everything in Standard, plus:");
  assert.deepEqual(PLAN_COMPARISON.map(p=>p.features.length),[3,6,3]);
  const all=PLAN_COMPARISON.flatMap(p=>[...p.features]);
  assert.equal(new Set(all).size,all.length);
  assert.match(PLAN_COMPARISON[1].features.find(s=>s.includes("accountant"))??"",/annual Excel backup \(web\)/);
});
