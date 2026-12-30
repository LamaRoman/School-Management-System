const {test} = require("node:test");
const assert = require("node:assert/strict");
const {Workbook} = require("exceljs");
const {generateBackupWorkbook, assertMatchingWorkbook, writeBackup, backupFilename} = require("../src/features/accountantReports/yearBackup.ts");
const sheet=(name,headers,rows)=>({name,description:"Synthetic test",headers,rows});
const fixture={schoolId:"synthetic-school",schoolName:"Synthetic School",academicYearId:"synthetic-year1",yearBS:"2083",generatedAt:"2026-12-29T00:00:00Z",sheets:[
  sheet("Students",["id","name","rollNo","sectionId","gender","status"],[["s1","=1+1",1,"sec1",null,"ACTIVE"]]),
  sheet("Grades",["id","name","displayOrder"],[["g1","V",5]]),
  sheet("Sections",["id","name","gradeId"],[["sec1","A","g1"]]),
  sheet("Fee categories",["id","name","isActive"],[["fee1","Tuition",true]]),
  sheet("Fee balances",["studentId","sectionId","expected","paidAllocated","balance","monthlyArrears"],[["s1","sec1",1000,600,400,100]]),
  sheet("Payments and receipts",["id","studentId","feeCategoryId","amount","paidMonth","receiptNumber","paymentDate","paymentMethod","deletedAt","correctionDate","noticeId"],[
    ["p1","s1","fee1",600,"Baisakh","R01","2083/01/03","BANK",null,null,null],
    ["p2","s1","fee1",200,"Jestha","R02","2083/02/03","BANK","2026-12-29T00:00:00Z","2083/02/04",null],
    ["p3","s1","fee1",100,"Chaitra","R03","2083/01/03","BANK",null,null,null]
  ]),
  sheet("Exam attendance",["id","studentId","examTypeId","presentDays","totalDays","cumulativePresent","cumulativeTotal"],[]),
]};
const asFile=(blob)=>new File([blob],"synthetic.xlsx");
async function load(file){const w=new Workbook();await w.xlsx.load(await file.arrayBuffer());return w;}
function rawTable(w,name){
  const index=w.getWorksheet("Archive index");
  let found;
  index.eachRow(row=>{if(row.getCell(2).value===name&&typeof row.getCell(3).value==="string"&&String(row.getCell(3).value).startsWith("Archive ")){found=[row.getCell(3).value,row.getCell(4).value,row.getCell(5).value,row.getCell(6).value];}});
  assert(found, "Archive index missing "+name); const [archive,start,records,fields]=found;const ws=w.getWorksheet(archive);
  return Array.from({length:records+1},(_,r)=>Array.from({length:fields},(_,c)=>ws.getCell(start+r,c+2).value));
}
test("organized XLSX retains all normalized literals and formula-like strings, readable views and reconciled totals",async()=>{
  const file=asFile(await generateBackupWorkbook(fixture));
  const parsed=await load(file);
  assert.equal(parsed.worksheets[0].name,"Start here");
  assert.equal(parsed.getWorksheet("Students").getCell("B8").value,"=1+1");
  assert.equal(parsed.getWorksheet("Students").getCell("C8").value,"V");
  for(const source of fixture.sheets)assert.deepEqual(rawTable(parsed,source.name),[source.headers,...source.rows]);
  assert.equal(parsed.getWorksheet("Backup information").getCell("B3").value,fixture.academicYearId);
  assert.equal(parsed.getWorksheet("Backup information").state,"hidden");
  assert(parsed.worksheets.filter(ws=>ws.name.startsWith("Archive ")).length >= 4);
  for(const ws of parsed.worksheets) assert.equal(ws.state,ws.name.startsWith("Archive ")||ws.name==="Backup information" ? "hidden" : "visible",ws.name);
  assert.equal(parsed.views[0].activeTab,0);
  assert(parsed.getWorksheet("Start here").getCell("B2").value);
  // Normal hidden state remains reversible via Excel Unhide, retaining raw data.
  const archive=parsed.getWorksheet("Archive fees");
  archive.state="visible";
  assert.deepEqual(rawTable(parsed,"Fee balances"),[fixture.sheets.find(x=>x.name==="Fee balances").headers,...fixture.sheets.find(x=>x.name==="Fee balances").rows]);
  const overview=parsed.getWorksheet("Annual overview");
  assert.equal(overview.getCell("C9").result,1000);
  assert.equal(overview.getCell("C10").result,600);
  assert.equal(overview.getCell("C11").result,400);
  assert.equal(overview.getCell("C13").result,700);
  assert.equal(overview.getCell("C14").result,100); // advance remains separate
  assert.equal(overview.getCell("C43").result,700);
  assert.equal(overview.getCell("C45").result,0);
  assert.equal(parsed.getWorksheet("Monthly allocations").getCell("F8").value,600);
  assert.equal(parsed.getWorksheet("Monthly allocations").getCell("G8").value,0);
  assert.equal(parsed.getWorksheet("Monthly allocations").getCell("Q8").value,100);
  assert.equal(parsed.getWorksheet("Student balances").views[0].ySplit,7);
  assert.equal(parsed.getWorksheet("Student balances").views[0].xSplit,5);
  assert(parsed.getWorksheet("Receipts").autoFilter);
  await assertMatchingWorkbook(file,fixture.schoolId,fixture.academicYearId);
  await assert.rejects(assertMatchingWorkbook(file,"another-school",fixture.academicYearId),/belongs to another/);
  await assert.rejects(assertMatchingWorkbook(file,fixture.schoolId,"another-year"),/belongs to another/);
  assert.notEqual(backupFilename(fixture),backupFilename({...fixture,yearBS:"2084"}));
});
test("legacy raw backup upgrades safely and subsequent same-handle writes retain organized identity",async()=>{
  const legacy=new Workbook();
  legacy.addWorksheet("Backup information").addRows([["Format","Zentara Shikshya academic-year backup v1"],["School ID",fixture.schoolId],["Academic year ID",fixture.academicYearId]]);
  let current=asFile(new Blob([new Uint8Array(await legacy.xlsx.writeBuffer())]));
  let writes=0;let pending;
  const handle={name:current.name,getFile:async()=>current,createWritable:async()=>({write:async blob=>{writes++;pending=blob},close:async()=>{current=asFile(pending)},abort:async()=>{}})};
  await writeBackup(handle,fixture);
  const updated={...fixture,sheets:fixture.sheets.map(s=>s.name==="Students"?{...s,rows:[["s1","Updated",1,"sec1",null,"ACTIVE"]]}:s)};
  await writeBackup(handle,updated);
  const parsed=await load(current);
  assert.equal(parsed.getWorksheet("Students").getCell("B8").value,"Updated");
  assert.equal(writes,2);
  assert(parsed.worksheets.filter(ws=>ws.name.startsWith("Archive ")).every(ws=>ws.state==="hidden"));
  assert.deepEqual(rawTable(parsed,"Students"),[updated.sheets[0].headers,...updated.sheets[0].rows]);
  await assert.rejects(writeBackup(handle,{...fixture,academicYearId:"another-year"}),/belongs to another/);
  await assert.rejects(writeBackup(handle,{...fixture,schoolId:"another-school"}),/belongs to another/);
  await assert.rejects(writeBackup(handle,{...fixture,sheets:[sheet("Bad",["id"],[[{}]])]}),/non-scalar/);
  assert.equal(writes,2);
});
test("empty export and plan-limited data provide no fictitious accounting or inventory rows",async()=>{
  const parsed=await load(asFile(await generateBackupWorkbook({...fixture,sheets:[sheet("Students",["id","name"],[])]})));
  assert.equal(parsed.getWorksheet("Journal"),undefined);
  assert.equal(parsed.getWorksheet("Inventory"),undefined);
  assert.equal(parsed.getWorksheet("Annual overview").getCell("C9").result,0);
  assert.deepEqual(rawTable(parsed,"Students"),[["id","name"]]);
});

test("accounting and fallback archive tabs are hidden and retain exact original data",async()=>{
  const extras=[sheet("Ledgers",["id","name"],[]),sheet("Future export table",["id","raw"],[["other-1","=2+2"]])];
  const data={...fixture,sheets:[...fixture.sheets,...extras]};
  const parsed=await load(asFile(await generateBackupWorkbook(data)));
  assert.equal(parsed.getWorksheet("Archive accounting").state,"hidden");
  assert.equal(parsed.getWorksheet("Archive other").state,"hidden");
  assert.deepEqual(rawTable(parsed,"Future export table"),[extras[1].headers,...extras[1].rows]);
  assert(parsed.worksheets.filter(ws=>ws.state==="visible").some(ws=>ws.name==="Start here"));
});
