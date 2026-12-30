const { test } = require("node:test");
const assert = require("node:assert/strict");
const { canRead, canWrite } = require("../src/features/subscriptions/subscriptionTypes.ts");

test("Same-tier active/grace anchor is original exact paid end, conversion and late renewal use activation", () => {
 const {paidTermAnchor}=require("../src/features/subscriptions/subscriptionTypes.ts");
 const sub={paidPlan:"STANDARD",periodStart:"2026-12-01T09:00:00Z",periodEnd:"2027-01-01T09:00:17Z",graceEnd:"2027-01-08T09:00:17Z",trialPlan:"PRO"};
 assert.equal(paidTermAnchor(sub,"STANDARD","renew",Date.parse("2026-12-30T00:00:00Z")),sub.periodEnd);
 assert.equal(paidTermAnchor(sub,"STANDARD","renew",Date.parse("2027-01-07T00:00:00Z")),sub.periodEnd);
 assert.equal(paidTermAnchor(sub,"STANDARD","renew",Date.parse(sub.graceEnd)),null);
 assert.equal(paidTermAnchor(sub,"PRO","renew",Date.parse("2027-01-02T00:00:00Z")),null);
 assert.equal(paidTermAnchor(sub,"BASIC","schedule_plan",Date.parse("2026-12-30T00:00:00Z")),sub.periodEnd);
});
test("Redacted staff access continues working without plan names or dates",()=>{
 const s={plan:null,status:"ACTIVE",readOnly:false,features:["CORE"],readableFeatures:["CORE"]};
 assert(canRead(s,"CORE"));assert(canWrite(s,"CORE"));assert(!canWrite({...s,readOnly:true},"CORE"));
});
test("Dashboard alerts are limited to timely renewal/trial, grace and expiry; paid renewal suppresses",()=>{
 const {subscriptionAlert}=require("../src/features/subscriptions/subscriptionTypes.ts");
 const now=Date.parse("2027-01-01T00:00:00Z"),iso=d=>new Date(now+d*86400000).toISOString();
 const base={plan:"BASIC",paidPlan:"BASIC",status:"ACTIVE",readOnly:false,features:["CORE"],readableFeatures:["CORE"],periodStart:iso(-20),periodEnd:iso(30),graceEnd:iso(37)};
 assert.equal(subscriptionAlert(base,now),null);
 assert.equal(subscriptionAlert({...base,periodEnd:iso(7),graceEnd:iso(14)},now).kind,"payment");
 assert.equal(subscriptionAlert({...base,periodEnd:iso(7.0001),graceEnd:iso(14)},now),null);
 assert.equal(subscriptionAlert({...base,periodEnd:iso(3),graceEnd:iso(10),nextPlan:"BASIC",nextPeriodStart:iso(3),nextPeriodEnd:iso(33)},now),null);
 assert.equal(subscriptionAlert({...base,status:"TRIAL",plan:"PRO",trialPlan:"PRO",trialEnd:iso(5)},now).kind,"trial");
 assert.equal(subscriptionAlert({...base,status:"TRIAL",plan:"PRO",trialPlan:"PRO",trialEnd:iso(9)},now),null);
 assert.equal(subscriptionAlert({...base,status:"GRACE",periodEnd:iso(-1),graceEnd:iso(6)},now).kind,"grace");
 assert.equal(subscriptionAlert({...base,status:"TRIAL",trialPlan:"PRO",plan:"PRO",periodEnd:iso(-1),graceEnd:iso(6),trialEnd:iso(9)},now).kind,"grace");
 assert.equal(subscriptionAlert({...base,status:"EXPIRED",readOnly:true},now).tone,"red");
 assert.equal(subscriptionAlert({...base,status:"UNASSIGNED",readOnly:true},now).tone,"red");
 assert.equal(subscriptionAlert({...base,status:"LEGACY"},now),null);
});
