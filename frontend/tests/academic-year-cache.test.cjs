const test = require("node:test");
const assert = require("node:assert/strict");
const { mutate, SWRConfig } = require("swr");
const { ACTIVE_YEAR_KEY, syncActiveYearCache } = require("../src/features/academics/academicYearCache.ts");

test("unmounted SWR readers receive current active year after create, activate and delete", async () => {
  const cache = SWRConfig.defaultValue.cache;
  const read = () => cache.get(ACTIVE_YEAR_KEY)?.data;
  await mutate(ACTIVE_YEAR_KEY, null, { revalidate: false });
  assert.equal(read(), null);
  const first = {id:"year-a",yearBS:"2083",isActive:true};
  const next = {id:"year-b",yearBS:"2084",isActive:false};
  const calls=[];
  const record = async (key,data,options) => {
    calls.push({key,options});
    return mutate(key,data,options);
  };
  await syncActiveYearCache([first], record);
  assert.deepEqual(read(), first);
  await syncActiveYearCache([first,next], record);
  assert.deepEqual(read(), first);
  await syncActiveYearCache([{...first,isActive:false},{...next,isActive:true}], record);
  assert.equal(read().id, "year-b");
  await syncActiveYearCache([{...first,isActive:false}], record);
  assert.equal(read(), null);
  assert.equal(calls.length,4);
  assert(calls.every(call => call.key === ACTIVE_YEAR_KEY && call.options.revalidate === false));
});
