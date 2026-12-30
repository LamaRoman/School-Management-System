import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeGradeQuery, selectActiveAcademicYear } from './activeAcademicYear.ts';

const historical = { id: 'old', yearBS: '2082', isActive: false };
const active = { id: 'current', yearBS: '2083', isActive: true };
test('active year wins even when a historical year is first', () => {
  assert.deepEqual(selectActiveAcademicYear([historical, active]), active);
  assert.deepEqual(activeGradeQuery(selectActiveAcademicYear([historical, active])), { academicYearId: 'current' });
});
test('missing active year never triggers an unfiltered grade request', () => {
  assert.equal(selectActiveAcademicYear([historical]), null);
  assert.equal(activeGradeQuery(null), null);
  assert.equal(activeGradeQuery(historical), null);
});
test('use authoritative yearBS rather than accepting a missing year label', () => {
  assert.equal(selectActiveAcademicYear([{ id: 'bad', yearNp: '2083', isActive: true }]), null);
  assert.equal(selectActiveAcademicYear([active])?.yearBS, '2083');
});
