const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Workbook, ValueType } = require('exceljs');
const { buildGradeSheetWorkbook, gradeSheetFilename } = require('../src/features/exams/gradeSheets/gradeSheetExcel.ts');
const context={schoolName:'Synthetic School',academicYearBS:'2083'};
const subjects=Array.from({length:10},(_,i)=>({id:`private-subject-${i}`,name:i===0?'English':`Subject ${i+1} with a very descriptive long name`,fullMarks:100}));
const fixture={gradeName:'V',sectionName:'A',examType:'First Terminal',isFinal:false,subjects,totalStudents:2,rows:[
  {studentId:'private-student-a',studentName:'=Synthetic Formula-Like Student Name With Extra Long Words For Wrapping',rollNo:1,subjects:subjects.map(s=>({subjectId:s.id,obtained:72.25,gpa:3.2})),totalObtained:722.5,totalFullMarks:1000,gpa:3.2},
  {studentId:'private-student-b',studentName:'Synthetic second',rollNo:2,subjects:subjects.map((s,i)=>({subjectId:s.id,obtained:73,weightedPercentage:73,gpa:3.2,isAbsent:i===0,notEntered:i===1})),totalObtained:584,totalFullMarks:1000,gpa:null,incomplete:true},
]};
async function reopen(data){const w=new Workbook();await w.xlsx.load(await buildGradeSheetWorkbook(data,context));return w.worksheets[0];}
test('grade sheet workbook exact context, literal formula-like names, numeric values and dense readable/frozen header after reopening',async()=>{
  const s=await reopen(fixture);
  assert.equal(s.getCell('A1').value,'Synthetic School');assert.match(s.getCell('A2').value,/First Terminal.*Grade Sheet/);assert.match(s.getCell('A3').value,/Academic year 2083 B.S.*Class V.*Section A/);
  assert.equal(s.views[0].ySplit,5);assert.equal(s.views[0].xSplit,2);assert.equal(s.columnCount,14);
  assert.equal(s.getCell('B6').type,ValueType.String);assert.equal(s.getCell('B6').value,fixture.rows[0].studentName);
  assert.equal(s.getCell('C6').value,72.25);assert.equal(s.getCell('M6').value,722.5);assert.equal(s.getCell('N6').value,3.2);assert.equal(s.getCell('N6').numFmt,'0.00');
  assert.equal(s.getCell('C7').value,'Ab');assert.equal(s.getCell('D7').value,'—');assert.equal(s.getCell('N7').value,'—');
  assert.equal(s.getCell('C4').fill.fgColor.argb,'FF115E59');assert.equal(s.getCell('M4').fill.fgColor.argb,'FFDEEFEA');
  assert.ok(s.getRow(6).height>=30);assert.ok(s.getColumn(2).width>=40);assert.equal(gradeSheetFilename(fixture),'V-A_First_Terminal');
  s.eachRow(row=>row.eachCell(cell=>{assert.notEqual(cell.type,ValueType.Formula);assert.doesNotMatch(String(cell.value),/private-(student|subject)-/);}));
});
test('annual grade sheet retains percentages and GPA but does not invent a total column',async()=>{
  const data={...fixture,isFinal:true,examType:'Final Examination',rows:fixture.rows.map((r,j)=>({...r,subjects:r.subjects.map(s=>({...s,weightedPercentage:j?73:72.5}))}))};const s=await reopen(data);
  assert.equal(s.columnCount,13);assert.equal(s.getCell('M4').value,'GPA');assert.equal(s.getCell('C6').value,72.5);assert.equal(s.getCell('M6').value,3.2);assert.equal(s.getCell('M6').numFmt,'0.00');assert.equal(s.getCell('M7').value,'—');
});

test('whole-number GPA and zero keep two displayed decimals but stay numeric',async()=>{
 const data={...fixture,rows: [4,0].map((gpa,i)=>({...fixture.rows[0],studentName:`Synthetic ${i}`,gpa}))};
 const sheet=await reopen(data);
 for(const [n,gpa] of [[6,4],[7,0]]){const cell=sheet.getCell(`N${n}`);assert.equal(cell.value,gpa);assert.equal(cell.numFmt,'0.00');assert.equal(cell.type,ValueType.Number);}
});
