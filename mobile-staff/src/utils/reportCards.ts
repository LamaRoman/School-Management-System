export interface ExamRef { id: string; name: string; isFinal: boolean }

type Attendance = { presentDays: number; totalDays: number };

export interface StudentReport {
  student: { name: string; className: string; section?: string | null; rollNo?: number | null };
  academicYear: string;
  examType: string;
  isTermReport: boolean;
  overallGpa: number | null;
  incomplete?: boolean;
  attendance?: Attendance | null;
  finalTermAttendance?: Attendance | null;
  annualAttendancePending?: boolean;
  promoted?: boolean;
  promotedTo?: string;
  subjects: {
    subjectName: string;
    creditHour: number;
    finalGrade?: string | null;
    gradePoint?: number | null;
    isAbsent?: boolean;
    notEntered?: boolean;
  }[];
}

export function studentReportPath(exam: ExamRef, studentId: string, academicYearId: string): string {
  return exam.isFinal
    ? '/reports/final/' + studentId + '/' + academicYearId
    : '/reports/term/' + studentId + '/' + exam.id;
}
