import { test } from 'node:test';
import assert from 'node:assert/strict';
import { studentReportPath } from './reportCards.ts';

test('loads term and annual report data from their respective endpoints', () => {
  assert.equal(studentReportPath({ id: 'e1', name: 'Term', isFinal: false }, 's1', 'y1'), '/reports/term/s1/e1');
  assert.equal(studentReportPath({ id: 'e2', name: 'Final', isFinal: true }, 's1', 'y1'), '/reports/final/s1/y1');
});
