const { test } = require("node:test");
const assert = require("node:assert/strict");
const { canRead, canWrite, featureForPath, quoteBand, isoFromNepal, nepalInput, periodAfter, FEATURES, PLANS, planComparisonFeatures, planComparisonInheritance } = require("../src/features/subscriptions/subscriptionTypes.ts");

test("feature navigation fails closed during subscription loading", () => {
  assert.equal(canRead(undefined, "CORE"), false);
  assert.equal(canWrite(undefined, "WEBSITE"), false);
});
test("Basic retains observations and fees while never exposing unfamiliar premium data", () => {
  const s = { readOnly: false, features: ["CORE","OBSERVATIONS","BASIC_FEES"], readableFeatures: ["CORE","OBSERVATIONS","BASIC_FEES"] };
  assert.equal(canWrite(s, featureForPath("/teacher/observations")), true);
  assert.equal(canWrite(s, featureForPath("/accountant/fees")), true);
  assert.equal(canRead(s, featureForPath("/admin/certificates")), false);
  assert.equal(canRead(s, featureForPath("/admin/gallery")), false);
});
test("Historical downgrade and expiry permit only reading previous features", () => {
  const s = { readOnly: false, features: ["CORE","OBSERVATIONS","BASIC_FEES"], readableFeatures: ["ACCOUNTING","WEBSITE"] };
  assert.equal(canRead(s, featureForPath("/accountant/accounting")), true);
  assert.equal(canWrite(s, featureForPath("/accountant/accounting")), false);
  assert.equal(canWrite({ ...s, readOnly: true }, "CORE"), false);
  assert.equal(canRead({ ...s, readOnly: true }, "CORE"), true);
});
test("Enrollment price band boundaries match approved proposal", () => {
  for(const [count,band] of [[0,"small"],[300,"small"],[301,"mid"],[600,"mid"],[601,"large"],[1000,"large"],[1001,"custom"]]) assert.equal(quoteBand(count),band);
});
test("Billing dates are Nepal-local, Gregorian month ends clamp correctly", () => {
  assert.equal(isoFromNepal("2026-12-30T00:00"), "2026-12-29T18:15:00.000Z");
  assert.equal(nepalInput("2026-12-29T18:15:00.000Z"), "2026-12-30T00:00");
  assert.equal(periodAfter("2027-01-31T09:00",1),"2027-02-28T09:00");
  assert.equal(periodAfter("2028-01-31T09:00",1),"2028-02-29T09:00");
  assert.equal(periodAfter("2026-12-29T19:40",12),"2027-12-29T19:40");
});
test("Package presentation matches approved feature allocation", () => {
  assert.equal(FEATURES.find(f=>f.key==="OBSERVATIONS").plan, "BASIC");
  assert.equal(FEATURES.find(f=>f.key==="ACCOUNTANT").plan, "STANDARD");
  assert.equal(FEATURES.find(f=>f.key==="PARENT_PORTAL").plan, "STANDARD");
  assert.equal(FEATURES.find(f=>f.key==="WEBSITE").plan, "PRO");
  assert.deepEqual(FEATURES.map(f=>PLANS.indexOf(f.plan)).sort(),[0,0,0,1,1,1,1,1,1,2,2,2]);
});

test("comparison cards show only tier additions and accurate web Excel backup", () => {
  assert.equal(planComparisonInheritance("BASIC"),null);
  assert.equal(planComparisonInheritance("STANDARD"),"Everything in Basic, plus:");
  assert.equal(planComparisonInheritance("PRO"),"Everything in Standard, plus:");
  assert.deepEqual(PLANS.map(plan=>planComparisonFeatures(plan).length),[3,6,3]);
  assert.equal(new Set(PLANS.flatMap(plan=>planComparisonFeatures(plan).map(f=>f.key))).size,FEATURES.length);
  assert.match(planComparisonFeatures("STANDARD").find(f=>f.key==="ACCOUNTANT").label,/annual Excel backup \(web\)/);
});
