const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../src/features/staff/TeacherAssignmentsPage.tsx'),'utf8');

test('both teacher roles share the multi-select layout with separate scoped endpoints',()=>{
 assert.match(src,/Subjects taught \{form\.isClassTeacher \? "\(optional\)" : "\(required\)"\}/);
 assert.match(src,/const selectedSubjects = form\.subjectIds/);
 assert.match(src,/if \(!form\.isClassTeacher && !selectedSubjects\.length\) return/);
 assert.match(src,/combined \? "\/teacher-assignments\/class-with-subjects" : subjectOnly \? "\/teacher-assignments\/subjects" : "\/teacher-assignments"/);
 assert.match(src,/subjectId: null/);
 assert.match(src,/\.\.\.\(combined \|\| subjectOnly \? \{ subjectIds: selectedSubjects \} : \{\}\)/);
 assert.doesNotMatch(src,/id="assignment-subject"/);
});
test('subjects follow the actual form section, choices clear on section and role changes, and stale submissions are refused',()=>{
 assert.match(src,/const formSectionId = form\.sectionId \|\| selectedSection/);
 assert.match(src,/const subjectsGradeId = grades\.find\(\(g\) => g\.sections\.some\(\(s\) => s\.id === formSectionId\)\)/);
 assert.match(src,/sectionId: e\.target\.value, subjectIds: \[\]/);
 assert.match(src,/isClassTeacher: e\.target\.value === "class", subjectIds: \[\]/);
 assert.match(src,/selectedSubjects\.some\(id => !subjects\.some\(s => s\.id === id\)\)/);
 assert.match(src,/if \(submitLock\.current\) return/);
});
