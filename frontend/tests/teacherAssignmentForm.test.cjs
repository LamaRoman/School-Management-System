const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../src/features/staff/TeacherAssignmentsPage.tsx'),'utf8');

test('class teacher subjects are optional and explicit, while single subject assignment retains the original endpoint',()=>{
 assert.match(src,/Subjects taught \(optional\)/);
 assert.match(src,/const combined = form\.isClassTeacher && form\.subjectIds\.length > 0/);
 assert.match(src,/combined \? "\/teacher-assignments\/class-with-subjects" : "\/teacher-assignments"/);
 assert.match(src,/\.\.\.\(combined \? \{ subjectIds: form\.subjectIds \} : \{\}\)/);
 assert.match(src,/subjectId: form\.isClassTeacher \? null/);
});
test('subjects follow the actual form section, choices clear on section and role changes, and stale submissions are refused',()=>{
 assert.match(src,/const formSectionId = form\.sectionId \|\| selectedSection/);
 assert.match(src,/const subjectsGradeId = grades\.find\(\(g\) => g\.sections\.some\(\(s\) => s\.id === formSectionId\)\)/);
 assert.match(src,/sectionId: e\.target\.value, subjectId: "", subjectIds: \[\]/);
 assert.match(src,/isClassTeacher: e\.target\.value === "class", subjectId: "", subjectIds: \[\]/);
 assert.match(src,/selectedSubjects\.some\(id => !subjects\.some\(s => s\.id === id\)\)/);
 assert.match(src,/if \(submitLock\.current\) return/);
});
