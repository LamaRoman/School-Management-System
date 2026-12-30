const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
// Guard both responsive variants: pointer-events alone leaves keyboard/form controls editable.
test('marks inputs and save remain natively disabled while current selection is loading or saving',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../src/features/exams/MarksEntryPage.tsx'),'utf8');
 assert.match(src,/const marksEditable = marksStatus === "ready" && !saving/);
 assert.match(src,/const updateMark[\s\S]*?if \(!marksEditable\) return/);
 assert.match(src,/if \(!currentAssignment \|\| !selectedExam \|\| !marksEditable\) return/);
 const controls=[...src.matchAll(/<input\b[\s\S]*?\/>/g)].map(m=>m[0]);
 assert.equal(controls.length,6);
 for(const control of controls){assert.match(control,/disabled=\{!marksEditable(?: \|\| m\.isAbsent)?\}/);}
 assert.match(src,/disabled=\{!marksEditable\} className="btn-primary"/);
});
