export const studentLedgerPath = (studentId: string, yearId: string) =>
  `/fees/student-ledger/${encodeURIComponent(studentId)}?academicYearId=${encodeURIComponent(yearId)}`;
