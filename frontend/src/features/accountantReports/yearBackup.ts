export type Sheet = { name: string; description: string; headers: string[]; rows: (string | number | boolean | null)[][] };
export type BackupData = { schoolId: string; schoolName: string; academicYearId: string; yearBS: string; generatedAt: string; sheets: Sheet[] };
type LocalHandle = {
  name: string;
  getFile(): Promise<File>;
  queryPermission?(options: { mode: "readwrite" }): Promise<string>;
  requestPermission?(options: { mode: "readwrite" }): Promise<string>;
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
};
export type PickerWindow = Window & { showSaveFilePicker?: (options: {suggestedName: string; types: {description:string;accept:Record<string,string[]>}[]}) => Promise<LocalHandle> };
const MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MARKER = "Zentara Shikshya academic-year backup v1";

async function Excel() {
  const mod = await import("exceljs");
  return ((mod as unknown as {default?: typeof import("exceljs")}).default ?? mod) as typeof import("exceljs");
}
export function backupFilename(data: Pick<BackupData,"schoolId"|"yearBS">) {
  return `Zentara-${data.schoolId.replace(/[^a-zA-Z0-9_-]/g,"_")}-${data.yearBS.replace(/[^a-zA-Z0-9_-]/g,"_")}.xlsx`;
}
// All source values are kept as scalar literals in the technical archive. Reader
// views are derived from those same records; the source is never mutated.
type Scalar = string | number | boolean | null;
type RecordRow = Record<string, Scalar>;
const MONTHS = ["Baisakh","Jestha","Ashadh","Shrawan","Bhadra","Ashwin","Kartik","Mangsir","Poush","Magh","Falgun","Chaitra"];
const NAVY = "FF173B42", TEAL = "FF0E766E", PALE = "FFE7F4F0", SLATE = "FF42566D", GRAY = "FFEEF2F5";
const STRIPE = "FFF5FAF8", WHITE = "FFFFFFFF", INK = "FF172B36";
const MONEY = '#,##0.00;[Red](#,##0.00);"-"';
const COUNT = '#,##0;[Red](#,##0);"-"';
const MAX_ROWS = 1048576;
const ARCHIVE_GROUPS: Record<string,string[]> = {
  "Archive people": ["Students","Guardians","Teachers","Staff accounts","Teacher assignments","Grades","Sections","Subjects","Exams"],
  "Archive academics": ["Daily attendance","Attendance totals","Exam attendance","Marks","Results","Observation categories","Observations"],
  "Archive fees": ["Fee categories","Fee structures","Fee discounts","Individual fees","Fee balances","Payments and receipts","Fee notices","Sent fee notices"],
  "Archive accounting": ["Journals","Journal lines","Ledgers","Stock documents","Stock lines","Stock items"],
};
const label = (value: Scalar | undefined) => typeof value === "string" ? value : value == null ? "" : String(value);
const pretty = (value: Scalar | undefined) => label(value).replaceAll("_"," ").toLowerCase().replace(/\b\w/g,c=>c.toUpperCase());
function numberValue(value: Scalar | undefined): number | null {
  if(typeof value==="number" && Number.isFinite(value))return value;
  if(typeof value==="string" && /^-?\d+(?:\.\d+)?$/.test(value)) {const n=Number(value); if(Number.isFinite(n))return n;}
  return null;
}
function moneySum(values: (Scalar | undefined)[]): number {
  return values.reduce<number>((sum,value)=>sum+Math.round((numberValue(value)??0)*100),0)/100;
}
function assertScalar(value: unknown): asserts value is Scalar {
  if (value === null || typeof value==="string" || typeof value==="boolean" || typeof value==="number"&&Number.isFinite(value))return;
  throw new Error("Unexpected non-scalar backup data; no workbook was changed.");
}
function colName(n:number){let out="";for(;n>0;n=Math.floor((n-1)/26))out=String.fromCharCode(65+(n-1)%26)+out;return out;}

export async function generateBackupWorkbook(data: BackupData): Promise<Blob> {
  const {Workbook} = await Excel();
  const workbook = new Workbook();
  workbook.creator = "Zentara Shikshya";
  const map = new Map<string,Sheet>();
  for(const source of data.sheets){
    if(map.has(source.name)||source.rows.length>MAX_ROWS-8||source.headers.length===0||source.headers.length>16383)throw new Error("Backup table exceeds Excel limits or is duplicated; no workbook was changed.");
    if(new Set(source.headers).size!==source.headers.length)throw new Error("Unexpected duplicate backup fields; no workbook was changed.");
    for(const row of source.rows){if(row.length!==source.headers.length)throw new Error("Invalid backup record width; no workbook was changed.");row.forEach(assertScalar);}
    map.set(source.name,source);
  }
  const view=(name:string):RecordRow[]=>{const s=map.get(name);return s?s.rows.map(row=>Object.fromEntries(s.headers.map((key,i)=>[key,row[i]]))):[];};
  const by=(rows:RecordRow[],key="id")=>new Map(rows.map(row=>[label(row[key]),row]));
  const grades=by(view("Grades")), sections=by(view("Sections")), students=by(view("Students")), guardians=by(view("Guardians")), teachers=by(view("Teachers"));
  const subjects=by(view("Subjects")), exams=by(view("Exams")), categories=by(view("Fee categories")), ledgers=by(view("Ledgers")), journals=by(view("Journals"));
  const stockItems=by(view("Stock items"));
  const gr=(id:Scalar|undefined)=>label(grades.get(label(id))?.name)||"Unknown";
  const se=(id:Scalar|undefined)=>label(sections.get(label(id))?.name)||"Unknown";
  const cls=(id:Scalar|undefined)=>gr(sections.get(label(id))?.gradeId);
  const studentKey=(id:Scalar|undefined,placement?:Scalar)=>{const s=students.get(label(id));const section=placement??s?.sectionId;return [s?.name??"Unlinked student",cls(section),se(section),s?.rollNo??null] as Scalar[];};
  const category=(id:Scalar|undefined)=>label(categories.get(label(id))?.name)||"Unknown fee";
  const exam=(id:Scalar|undefined)=>label(exams.get(label(id))?.name)||"Unknown exam";
  const subject=(id:Scalar|undefined)=>label(subjects.get(label(id))?.name)||"Unknown subject";
  const order=[...students.values()].sort((a,b)=>(numberValue(grades.get(label(sections.get(label(a.sectionId))?.gradeId))?.displayOrder)??999)-(numberValue(grades.get(label(sections.get(label(b.sectionId))?.gradeId))?.displayOrder)??999)||se(a.sectionId).localeCompare(se(b.sectionId))||(numberValue(a.rollNo)??999)-(numberValue(b.rollNo)??999)||label(a.name).localeCompare(label(b.name)));
  const placementRank=new Map(order.map((s,i)=>[label(s.id),i]));
  const rank=(id:Scalar|undefined)=>placementRank.get(label(id))??Number.MAX_SAFE_INTEGER;
  type WS=ReturnType<typeof workbook.addWorksheet>;
  const solid=(argb:string)=>({type:"pattern" as const,pattern:"solid" as const,fgColor:{argb}});
  const font=(color=INK,bold=false,size=10)=>({name:"Arial",size,bold,color:{argb:color}});
  const rowStyle=(ws:WS,r:number,start:number,end:number,color?:string,bold=false)=>{const row=ws.getRow(r);row.height=17;for(let c=start;c<=end;c++){const cell=row.getCell(c);cell.font=font(INK,bold);cell.alignment={vertical:"middle",wrapText:false};if(color)cell.fill=solid(color);}};
  function sheet(name:string,title:string,note:string,widths:number[],color=TEAL,freeze=0,freezeColumns=0){
    const ws=workbook.addWorksheet(name,{properties:{tabColor:{argb:color}},views:[{showGridLines:false,state:freeze?"frozen":"normal",ySplit:freeze,xSplit:freezeColumns}]});
    ws.columns=[{width:2.5},...widths.map(width=>({width}))];
    ws.getCell("B2").value=title;ws.getCell("B2").font=font(NAVY,true,16);ws.getRow(2).height=26;
    for(let c=2;c<=widths.length+1;c++)ws.getRow(2).getCell(c).border={bottom:{style:"thin",color:{argb:"FFBDD9D3"}}};
    ws.getCell("B3").value=name;ws.getCell("B3").font=font(SLATE);
    // Long explanatory text spans an otherwise empty row, with wrapping.
    ws.mergeCells(5,2,5,widths.length+1);ws.getCell("B5").value=note;ws.getCell("B5").font={...font(SLATE),italic:true};ws.getCell("B5").alignment={vertical:"middle",wrapText:true};ws.getRow(5).height=30;
    return ws;
  }
  function put(ws:WS,r:number,values:Scalar[],formatCols:number[]=[],stripe=false){
    values.forEach((v,i)=>{assertScalar(v);const cell=ws.getRow(r).getCell(i+2);cell.value=v;cell.font=font();cell.alignment={vertical:"middle",wrapText:false};if(stripe)cell.fill=solid(STRIPE);if(formatCols.includes(i))cell.numFmt=MONEY});
    ws.getRow(r).height=17;
  }
  function table(ws:WS,start:number,headers:string[],rows:Scalar[][],currency:number[]=[],filter=true) {
    if(start+rows.length>MAX_ROWS)throw new Error("Backup data exceeds Excel row capacity; the existing workbook has not been changed.");
    put(ws,start,headers);
    const h=ws.getRow(start);h.height=25;for(let i=0;i<headers.length;i++){const cell=h.getCell(i+2);cell.fill=solid(NAVY);cell.font=font(WHITE,true);cell.alignment={vertical:"middle",horizontal:"center",wrapText:true};}
    for(let i=0;i<rows.length;i++)put(ws,start+i+1,rows[i],currency,i%2===0);
    if(filter)ws.autoFilter={from:{row:start,column:2},to:{row:start+rows.length,column:headers.length+1}};
    return {first:start+1,last:start+rows.length};
  }
  function section(ws:WS,r:number,title:string,cols=5){rowStyle(ws,r,2,cols+1,PALE,true);ws.getCell(r,2).value=title;ws.getCell(r,2).font=font(NAVY,true);ws.getRow(r).height=22;}
  function summaryRow(ws:WS,r:number,title:string,cols:number){rowStyle(ws,r,2,cols+1,PALE,true);ws.getCell(r,2).value=title;ws.getRow(r).height=23;}
  function result(ws:WS,r:number,c:number,formula:string,cache:number){const cell=ws.getCell(r,c);cell.value={formula,result:cache};cell.numFmt=MONEY;cell.font=font(NAVY,true);}
  function sumCells(ws:WS,row:number,columns:number[],sourceRows:Scalar[][],first:number,last:number){
    for(const c of columns){const value=moneySum(sourceRows.map(r=>r[c-2]));result(ws,row,c,last>=first?`SUM(${colName(c)}${first}:${colName(c)}${last})`:"0",value);}
  }
  // Cover/index is intentionally first, with technically scoped data to the right.
  const cover=sheet("Start here","Zentara Shikshya","Confidential school records. One academic year per workbook. This is a readable snapshot, not a database restore.",[26,64,20,18]);
  cover.mergeCells("B7:E7");cover.getCell("B7").value=data.schoolName;cover.getCell("B7").font=font(NAVY,true,22);cover.getCell("B7").fill=solid(PALE);cover.getCell("B7").alignment={wrapText:true,vertical:"middle"};cover.getRow(7).height=42;
  cover.mergeCells("B8:E8");cover.getCell("B8").value=`Annual school backup — ${data.yearBS} B.S.`;cover.getCell("B8").font=font(TEAL,true,16);cover.getRow(8).height=28;
  cover.mergeCells("B9:E9");cover.getCell("B9").value=`Snapshot time (UTC): ${data.generatedAt}`;cover.getCell("B9").font=font(SLATE);cover.getRow(9).height=20;
  section(cover,11,"Where to find information",4);
  const overview=sheet("Annual overview","School year overview",`Academic year ${data.yearBS} B.S. Values reflect the snapshot, not a certified closed-year report.`,[36,20,50,25,20]);
  const balanceRows=view("Fee balances").sort((a,b)=>(numberValue(b.balance)??0)-(numberValue(a.balance)??0)||rank(a.studentId)-rank(b.studentId)).map(b=>[...studentKey(b.studentId,b.sectionId),b.expected,b.paidAllocated,b.balance,b.monthlyArrears,b.balance===null?"Not recorded":(numberValue(b.balance)??0)>0?"Outstanding":(numberValue(b.expected)??0)>0?"Paid":"No fees due"]);
  const bal=sheet("Student balances","Student fee balances (NPR)","Obligations due through the elapsed month of this academic year, or the full selected past year, as calculated by the school system.",[25,10,10,8,18,18,18,18,19],TEAL,7,5);
  const bt=table(bal,7,["Student","Class","Section","Roll","Expected (NPR)","Paid allocated","Outstanding","Monthly arrears","Status"],balanceRows,[4,5,6,7]);const btotal=bt.last+1;
  summaryRow(bal,btotal,"School total",9);sumCells(bal,btotal,[6,7,8,9],balanceRows,bt.first,bt.last);
  if(balanceRows.length)bal.addConditionalFormatting({ref:`H${bt.first}:H${bt.last}`,rules:[{type:"cellIs",priority:1,operator:"greaterThan",formulae:[0],style:{fill:solid("FFFDEAE8"),font:{color:{argb:"FFA83131"}}}}]});
  const paymentRows=view("Payments and receipts");
  const valid=paymentRows.filter(p=>!p.deletedAt);const allocations=new Map<string,number[]>();
  for(const p of valid){const key=label(p.studentId);const arr=allocations.get(key)??Array<number>(13).fill(0);const month=MONTHS.indexOf(label(p.paidMonth));arr[month<0?12:month]+=Math.round((numberValue(p.amount)??0)*100);allocations.set(key,arr);}
  const studentIds=[...new Set([...order.map(s=>label(s.id)),...allocations.keys()])];studentIds.sort((a,b)=>(allocations.get(b)??[]).reduce((x,y)=>x+y,0)-(allocations.get(a)??[]).reduce((x,y)=>x+y,0)||rank(a)-rank(b));
  const monthlyRows=studentIds.map(id=>[...studentKey(id),...(allocations.get(id)??Array<number>(13).fill(0)).map(n=>n/100),null]);
  const monthly=sheet("Monthly allocations","Monthly fee payment allocations (NPR)","Recorded valid receipts by fee month only, not an expected monthly billing schedule. Fixed or unspecified months are separate. Zero means no recorded allocation.",[25,10,10,8,...Array<number>(12).fill(13),16,16],TEAL,7,5);
  const mt=table(monthly,7,["Student","Class","Section","Roll",...MONTHS,"Other / fixed","Total"],monthlyRows,Array.from({length:14},(_,i)=>i+4));
  for(let i=0;i<monthlyRows.length;i++){const r=mt.first+i;const value=moneySum(monthlyRows[i].slice(4,17));monthlyRows[i][17]=value;result(monthly,r,19,`SUM(F${r}:R${r})`,value);}
  const mtotal=mt.last+1;summaryRow(monthly,mtotal,"Recorded allocated payments",18);sumCells(monthly,mtotal,Array.from({length:14},(_,i)=>i+6),monthlyRows,mt.first,mt.last);
  const receiptRecords=paymentRows.slice().sort((a,b)=>label(a.paymentDate).localeCompare(label(b.paymentDate))||label(a.receiptNumber).localeCompare(label(b.receiptNumber))||MONTHS.indexOf(label(a.paidMonth))-MONTHS.indexOf(label(b.paidMonth)));
  const receipts=sheet("Receipts","Payment and receipt history (NPR)","Each row represents a fee allocation, so receipt numbers may repeat. Reversed allocations are preserved but excluded from valid totals.",[28,25,10,10,8,14,28,18,13,18,14,18,22],TEAL,7);
  const noticeBy=by(view("Fee notices"));
  const rr=receiptRecords.map(p=>[p.receiptNumber,...studentKey(p.studentId),p.paymentDate,category(p.feeCategoryId),p.paidMonth||"Other / fixed",pretty(p.paymentMethod),p.amount,p.deletedAt?"Voided":"Valid",p.correctionDate??null,noticeBy.get(label(p.noticeId))?.reference??null]);
  const rt=table(receipts,7,["Receipt","Student","Class","Section","Roll","Date (BS)","Fee category","Fee month","Method","Amount (NPR)","Status","Correction date","Fee notice"],rr,[9]);const rtotal=rt.last+2;
  const validTotal=moneySum(valid.map(p=>p.amount));summaryRow(receipts,rtotal,"Valid payments total",13);
  result(receipts,rtotal,11,rr.length?`SUMIFS(K${rt.first}:K${rt.last},L${rt.first}:L${rt.last},"Valid")`:"0",validTotal);
  // Summary uses Excel formulas with cached results, and derives the cash/due
  // distinction rather than assuming advance receipts must equal applied amounts.
  section(overview,7,"Fee position (NPR)",4);
  const totals=[4,5,6,7].map(i=>moneySum(balanceRows.map(r=>r[i])));
  const summaryLabels=[["Expected fees due","Expected through snapshot"],["Paid against fees","Allocated against due obligations"],["Outstanding balance","Expected less allocated"],["Monthly arrears","Prior-month overdue amount"],["Recorded valid payments","Includes all valid receipt allocations"],["Allocation difference","Valid payments less paid against due"]];
  summaryLabels.forEach((v,i)=>{put(overview,i+9,[v[0],null,v[1]]);});
  totals.forEach((v,i)=>result(overview,i+9,3,`'Student balances'!${colName(i+6)}${btotal}`,v));
  result(overview,13,3,`'Receipts'!K${rtotal}`,validTotal);result(overview,14,3,"C13-C10",moneySum([validTotal,-totals[1]]));overview.getCell("B11").font=font(NAVY,true);overview.getCell("B11").fill=solid(PALE);overview.getCell("C11").fill=solid(PALE);
  section(overview,17,"School records",4);
  [["Students",students.size],["Teachers",teachers.size],["Daily attendance entries",view("Daily attendance").length],["Subject marks",view("Marks").length],["Consolidated results",view("Results").length],["Unique valid receipt numbers",new Set(valid.map(p=>label(p.receiptNumber)).filter(Boolean)).size]].forEach((v,i)=>{put(overview,i+19,v as Scalar[]);overview.getCell(i+19,3).numFmt=COUNT;});
  section(overview,27,"Monthly fee allocation totals (NPR)",4);
  table(overview,29,["Fee month","Recorded allocated"],[...MONTHS,"Other / fixed"].map(m=>[m,null]),[],false);
  for(let i=0;i<13;i++){const cached=moneySum(monthlyRows.map(r=>r[i+4]));result(overview,30+i,3,`'Monthly allocations'!${colName(i+6)}${mtotal}`,cached);}
  summaryRow(overview,43,"Total",2);result(overview,43,3,"SUM(C30:C42)",validTotal);
  put(overview,45,["Fee balance reconciliation",null]);overview.mergeCells("B46:E46");overview.getCell("B46").value="A nonzero difference indicates the saved balance records need review; advance payments may explain the separate allocation difference.";overview.getCell("B46").alignment={wrapText:true,vertical:"middle"};overview.getRow(46).height=32;
  result(overview,45,3,"C9-C10-C11",moneySum([totals[0],-totals[1],-totals[2]]));
  const roster=sheet("Students","Student and guardian directory","Placement is from the selected academic year. Profile and contacts are latest recorded values.",[25,10,10,8,12,14,20,20,20,19,34],SLATE,7);
  table(roster,7,["Student","Class","Section","Roll","Gender","Status","Father","Mother","Guardian","Guardian phone","Address","Father phone","Mother phone","Father occupation","Mother occupation","Food allergy","Government student ID","Parent email","Transportation required","Medical condition","Medical details"],order.map(s=>{const g=guardians.get(label(s.id))??{};return [...studentKey(s.id),s.gender??null,pretty(s.status),g.fatherName??null,g.motherName??null,g.guardianName??null,g.guardianPhone??null,g.address??null,g.fatherPhone??null,g.motherPhone??null,g.fatherOccupation??null,g.motherOccupation??null,s.foodAllergy??null,s.governmentStudentId??null,g.parentEmail??null,s.transportationRequired==null?null:s.transportationRequired?"Yes":"No",s.medicalCondition??null,s.medicalDetails??null];}));
  const attend=sheet("Attendance","Daily attendance register","Daily entries as recorded. Annual and frozen exam attendance totals are retained in Archive academics.",[25,10,10,8,16,16,40],SLATE,7);
  table(attend,7,["Student","Class","Section","Roll","Date (BS)","Status","Remarks"],view("Daily attendance").sort((a,b)=>label(a.date).localeCompare(label(b.date))||rank(a.studentId)-rank(b.studentId)).map(r=>[...studentKey(r.studentId),r.date,pretty(r.status),r.remarks]));
  const results=sheet("Exam results","Consolidated academic results","Recorded percentages and GPA; unrecorded values remain blank.",[25,10,10,8,13,15,24,30],SLATE,7);
  table(results,7,["Student","Class","Section","Roll","GPA","Percentage","Promotion","Remarks"],view("Results").sort((a,b)=>rank(a.studentId)-rank(b.studentId)).map(r=>[...studentKey(r.studentId),r.totalGpa,r.totalPercentage,r.promoted?(r.promotedTo||"Promoted"):"Not marked promoted",r.remarks]));
  for(let i=8;i<=results.rowCount;i++){results.getCell(i,6).numFmt="0.00";results.getCell(i,7).numFmt='0.00"%"';}
  const marks=sheet("Marks","Subject marks by exam","Marks as exported, with no external recalculation. Full marks and subject definitions are in School setup and Archive people.",[25,10,10,8,24,22,14,14,12],SLATE,7);
  table(marks,7,["Student","Class","Section","Roll","Subject","Exam","Theory","Practical","Absent"],view("Marks").map(r=>[...studentKey(r.studentId),subject(r.subjectId),exam(r.examTypeId),r.theoryMarks,r.practicalMarks,r.isAbsent?"Yes":"No"]));
  const setup=sheet("School setup","School setup and staff","Selected-year classes, staff, assignments, subjects and configured fees. Raw technical records are in Archive people and Archive fees.",[30,30,18,18,18,20,18],SLATE);
  let sr=7;
  function setupBlock(title:string,headers:string[],rows:Scalar[][],currency:number[]=[]){section(setup,sr,title,7);sr+=2;const x=table(setup,sr,headers,rows,currency,false);sr=x.last+3;}
  setupBlock("Classes and sections",["Class","Section","Students"],[...sections.values()].map(v=>[gr(v.gradeId),v.name,order.filter(s=>s.sectionId===v.id).length]));
  setupBlock("Teachers",["Teacher","Email","Phone","Active"],[...teachers.values()].map(v=>[v.name,v.email,v.phone,v.isActive?"Yes":"No"]));
  setupBlock("Teacher assignments",["Teacher","Class","Section","Subject","Class teacher","Temporary"],view("Teacher assignments").map(v=>[teachers.get(label(v.teacherId))?.name??"Unlinked teacher",cls(v.sectionId),se(v.sectionId),v.subjectId?subject(v.subjectId):"Class teacher",v.isClassTeacher?"Yes":"No",v.isTemporary?"Yes":"No"]));
  setupBlock("Subjects",["Subject","Class","Theory marks","Practical marks","Credit hours","Optional"],[...subjects.values()].map(v=>[v.name,gr(v.gradeId),v.fullTheoryMarks,v.fullPracticalMarks,v.creditHour,v.isOptional?"Yes":"No"]));
  setupBlock("Fee structures",["Fee category","Class","Frequency","Amount (NPR)","Exam"],view("Fee structures").map(v=>[category(v.feeCategoryId),gr(v.gradeId),pretty(v.frequency),v.amount,v.examTypeId?exam(v.examTypeId):null]),[3]);
  const indexEntries:Scalar[][]=[["Annual overview","School totals and monthly allocation summary","Overview"],["Student balances","Student fee amounts due, paid and outstanding","Finance"],["Monthly allocations","Recorded payment allocation by month","Finance"],["Receipts","Readable receipt allocation history and corrections","Finance"],["Students","Class, section, roll and guardian contact details","School records"],["Attendance","Daily attendance history","Academics"],["Exam results","Consolidated results and promotion status","Academics"],["Marks","Subject and exam-level marks","Academics"],["School setup","Classes, teachers, subjects and fee structures","School records"]];
  if(map.has("Journals")&&map.has("Journal lines")){
    const journal=sheet("Journal","Accounting journal (NPR)","One row per ledger line; full source records and exact decimal strings remain in Archive accounting.",[16,16,16,44,33,18,18,31],TEAL,7);
    const jr=view("Journal lines").map(v=>{const j=journals.get(label(v.journalId))??{},l=ledgers.get(label(v.ledgerId))??{};return [j.fiscalRef??(j.number==null?null:String(j.number)),j.postingDate??null,pretty(j.kind),j.narration??null,l.name??"Unlinked ledger",numberValue(v.debit),numberValue(v.credit),j.feeReceiptNumber??null];});
    const jt=table(journal,7,["Voucher","Date (BS)","Type","Narration","Ledger","Debit","Credit","Receipt reference"],jr,[5,6]);const total=jt.last+1;summaryRow(journal,total,"Total",8);sumCells(journal,total,[7,8],jr,jt.first,jt.last);put(journal,total+2,["Journal debit less credit",null]);result(journal,total+2,7,`G${total}-H${total}`,moneySum([moneySum(jr.map(r=>r[5])),-moneySum(jr.map(r=>r[6]))]));
    indexEntries.push(["Journal","Accounting ledger lines, debits, credits and references","Finance"]);
  }
  if(map.has("Stock documents")&&map.has("Stock lines")){
    const stock=sheet("Inventory","Inventory transaction records (NPR)","Selected-year posted stock records only. Exact decimal source values remain in Archive accounting.",[16,18,26,22,28,15,16,17,16,17],TEAL,7);
    const docs=by(view("Stock documents"));
    const rows=view("Stock lines").map(l=>{const d=docs.get(label(l.documentId))??{},j=journals.get(label(d.journalId))??{};return [d.documentDate??null,pretty(d.kind),d.externalRef??null,j.fiscalRef??null,l.itemName??stockItems.get(label(l.itemId))?.name??"Unlinked item",numberValue(l.quantity),numberValue(l.unitPrice),numberValue(l.amount),numberValue(l.discount),numberValue(l.vatAmount)];});
    table(stock,7,["Document date (BS)","Type","External reference","Voucher","Item","Quantity","Unit price","Amount","Discount","VAT"],rows,[6,7,8,9]);
    indexEntries.push(["Inventory","Stock transactions (if included in export)","Finance"]);
  }
  indexEntries.push(["Archive index","Right-click any sheet tab → Unhide to view original records.","Hidden archive"]);
  table(cover,13,["Worksheet","What you can find","Group"],indexEntries,[],false);
  // Hidden, compatible identity sentinel. Keep its positions stable forever so a
  // v1 raw workbook upgrades safely and the same school/year guard still runs.
  const metadata=workbook.addWorksheet("Backup information");
  metadata.state="hidden";
  const metadataRows:Scalar[][]=[
    ["Format",MARKER],["School ID",data.schoolId],["Academic year ID",data.academicYearId],
    ["School",data.schoolName],["Academic year (BS)",data.yearBS],["Snapshot time (UTC)",data.generatedAt],
    ["Scope","This workbook is replaced at each backup. It is a readable export, not a full database restore."],
    ["Privacy","Confidential. Store securely; no account passwords, authentication tokens or proof images."],
    [],["Sheet","Rows","Description","Columns"],...data.sheets.map(s=>[s.name,s.rows.length,s.description,s.headers.join(", ")]),
  ];
  metadata.addRows(metadataRows);
  const archiveIndex=sheet("Archive index","Technical archive index","Original table names, field headers, row counts and values are preserved. See the header row on each named archive tab. The compatibility identity sheet is also retained.",[28,29,14,14,12,70],"FF9AA7AF",7);
  // Keep complete technical records, but hide their tabs from normal workbook navigation.
  archiveIndex.state="hidden";
  const archiveEntries:Scalar[][]=[];
  const grouped=new Set(Object.values(ARCHIVE_GROUPS).flat());
  const groups={...ARCHIVE_GROUPS,"Archive other":data.sheets.map(s=>s.name).filter(name=>!grouped.has(name))};
  for(const [base,names] of Object.entries(groups)){
    let ws:WS|undefined;let row=7;let part=0;
    for(const name of names){
      const source=map.get(name);if(!source)continue;
      if(!ws||row+source.rows.length+2>MAX_ROWS){part++;const tabName=part===1?base:`${base} ${part}`;ws=sheet(tabName,tabName,"Exact normalized backend values and original field names. This is the machine-readable source archive.",Array<number>(11).fill(28),"FF9AA7AF");ws.state="hidden";row=7;}
      ws.getCell(row,2).value=source.name;ws.getCell(row,2).font=font(NAVY,true);ws.getCell(row,2).fill=solid(PALE);ws.getCell(row,3).value=`${source.rows.length} records`;
      const headerRow=row+1;put(ws,headerRow,source.headers);for(let i=0;i<source.headers.length;i++){const c=ws.getCell(headerRow,i+2);c.fill=solid(GRAY);c.font=font(NAVY,true);}
      for(let i=0;i<source.rows.length;i++)put(ws,headerRow+i+1,source.rows[i]);
      archiveEntries.push([source.name,ws.name,headerRow,source.rows.length,source.headers.length,source.description]);row=headerRow+source.rows.length+3;
    }
  }
  const ai=table(archiveIndex,7,["Original table","Archive worksheet","Header row","Records","Fields","Description"],archiveEntries,[],true);
  section(archiveIndex,ai.last+3,"Original backup metadata",6);
  metadataRows.forEach((v,i)=>put(archiveIndex,ai.last+5+i,v));
  workbook.views=[{x:0,y:0,width:14000,height:10000,firstSheet:0,activeTab:0,visibility:"visible"}];
  workbook.calcProperties.fullCalcOnLoad=true;
  const bytes = await workbook.xlsx.writeBuffer();
  return new Blob([new Uint8Array(bytes as ArrayBuffer)],{type:MIME});
}

export async function assertMatchingWorkbook(file: File, schoolId:string, academicYearId:string) {
  if(file.size === 0) return; // Newly chosen save path. No nonempty file is overwritten without validation.
  const {Workbook} = await Excel();
  const workbook = new Workbook();
  try { await workbook.xlsx.load(await file.arrayBuffer()); }
  catch { throw new Error("That file is not a valid Zentara backup. Choose another file."); }
  const sheet = workbook.getWorksheet("Backup information");
  if(sheet?.getCell("B1").value !== MARKER || sheet.getCell("B2").value !== schoolId || sheet.getCell("B3").value !== academicYearId) {
    throw new Error("That workbook belongs to another school or academic year, or is not a Zentara backup. Nothing was overwritten.");
  }
}

function db(): Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const open = indexedDB.open("zentara-academic-year-backup",1);
    open.onupgradeneeded=()=>open.result.createObjectStore("files");
    open.onsuccess=()=>resolve(open.result);
    open.onerror=()=>reject(open.error);
  });
}
export async function savedFile(key:string): Promise<LocalHandle|undefined> {
  try {
    const database=await db();
    return await new Promise((resolve,reject)=>{
      const req=database.transaction("files","readonly").objectStore("files").get(key);
      req.onsuccess=()=>{database.close();resolve(req.result);};
      req.onerror=()=>{database.close();reject(req.error);};
    });
  } catch { return undefined; }
}
export async function rememberFile(key:string,handle:LocalHandle) {
  try {
    const database=await db();
    await new Promise<void>((resolve,reject)=>{
      const tx=database.transaction("files","readwrite");
      tx.objectStore("files").put(handle,key);
      tx.oncomplete=()=>{database.close();resolve();};
      tx.onerror=()=>{database.close();reject(tx.error);};
    });
  } catch { /* Unsupported persistence; chooser remains available. */ }
}
export async function pickBackupFile(filename:string) {
  return (window as PickerWindow).showSaveFilePicker?.({suggestedName:filename,types:[{description:"Excel workbook",accept:{[MIME]:[".xlsx"]}}]});
}
export async function writeBackup(handle:LocalHandle, data:BackupData) {
  // Fully prepare before opening a writable stream; close commits atomically.
  await assertMatchingWorkbook(await handle.getFile(),data.schoolId,data.academicYearId);
  const blob=await generateBackupWorkbook(data);
  await assertMatchingWorkbook(await handle.getFile(),data.schoolId,data.academicYearId);
  const writer=await handle.createWritable();
  try { await writer.write(blob); await writer.close(); }
  catch(error) { try { await writer.abort(); } catch {} throw error; }
}
export async function downloadBackup(data:BackupData) {
  const blob=await generateBackupWorkbook(data);
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url; link.download=backupFilename(data);
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60_000);
}
