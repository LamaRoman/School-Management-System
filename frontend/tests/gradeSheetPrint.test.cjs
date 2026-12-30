const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const excel = require('../src/features/exams/gradeSheets/gradeSheetExcel.ts');
const source = fs.readFileSync(path.join(__dirname, '../src/lib/printUtils.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions:{ module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022 } }).outputText;
function setup() {
  const module = { exports:{} };
  let html = '';
  const win = { document:{ write(value){html=value}, close(){} }, print(){} };
  vm.runInNewContext(compiled,{module,exports:module.exports,require(name){
    if(name==='./api') return {api:{ get:async url=>url==='/school'?{name:'Synthetic School'}:{} }};
    if(name==='@/features/exams/gradeSheets/gradeSheetExcel') return excel;
    if(name==='./certificateDesigns') return {CERTIFICATE_DESIGNS:[]};
    throw new Error('Unexpected import '+name);
  },window:{open:()=>win}});
  return { print:async data=>{await module.exports.printGradeSheet(data);return html;} };
}
test('grade sheet print keeps two GPA decimals, leaves marks untouched and does not invent a missing result', async()=>{
  const cases = [[2.5,false,'2.50'],[3.7,false,'3.70'],[3.4,false,'3.40'],[4,false,'4.00'],[0,false,'0.00'],[null,true,'—']];
  const subjects=[{id:'s',name:'English',fullMarks:100}];
  const rows=cases.map(([gpa,incomplete],i)=>({studentId:String(i),studentName:'Student '+i,rollNo:i+1,subjects:[{subjectId:'s',obtained:75,weightedPercentage:75,gpa}],totalObtained:75,totalFullMarks:100,gpa,incomplete}));
  for(const isFinal of [false,true]){
    const html=await setup().print({gradeName:'V',sectionName:'A',examType:'Exam',isFinal,subjects,rows,totalStudents:rows.length});
    const printed=[...html.matchAll(/<td class="summary-cell text-center bold">([^<]+)<\/td>/g)].map(m=>m[1]);
    const values=isFinal?printed:printed.filter((_,i)=>i%2===1);
    assert.deepEqual(values,cases.map(c=>c[2]));
    assert.match(html,/<td class="text-center">75<\/td>/);
  }
});
