/**
 * Grading system, matching the school's own printed grade sheets.
 *
 * This scale is shared by grade calculations, PDFs and the Admin reference table.
 */

export interface GradeResult {
  grade: string;
  gpa: number | null;
  description: string;
}

export interface GradingScaleEntry {
  min: number;
  grade: string;
  gpa: number | null;
  description: string;
  range: string;
}

/**
 * Matches the school's printed grade sheet exactly.
 *
 * Note there is no NG / Non-Graded band: every interval down to 0% carries a
 * grade point, the lowest being E at 0.8, so no subject is ever excluded from a
 * GPA average. (Previously an NG subject had a null grade point and was
 * skipped, which quietly inflated the average of a struggling student.)
 *
 * There is no pass / fail and no rank: a report card shows grades, grade
 * points and the credit-weighted GPA. An absent paper prints "Ab", not E.
 *
 * Verified against a real printed sheet: grades B+, C+, B+, C+, B, B, C at
 * equal credit hours give 2.69, the GPA that sheet shows.
 */
export const GRADING_SCALE: GradingScaleEntry[] = [
  { min: 90, grade: "A+", gpa: 4.0, description: "Outstanding", range: "90% to 100%" },
  { min: 80, grade: "A", gpa: 3.6, description: "Excellent", range: "80% to Below 90%" },
  { min: 70, grade: "B+", gpa: 3.2, description: "Very Good", range: "70% to Below 80%" },
  { min: 60, grade: "B", gpa: 2.8, description: "Good", range: "60% to Below 70%" },
  { min: 50, grade: "C+", gpa: 2.4, description: "Satisfactory", range: "50% to Below 60%" },
  { min: 40, grade: "C", gpa: 2.0, description: "Acceptable", range: "40% to Below 50%" },
  { min: 30, grade: "D+", gpa: 1.6, description: "Partially Acceptable", range: "30% to Below 40%" },
  { min: 20, grade: "D", gpa: 1.2, description: "Insufficient", range: "20% to Below 30%" },
  { min: 0, grade: "E", gpa: 0.8, description: "Very Insufficient", range: "0 to Below 20%" },
];

/**
 * Get grade and GPA from a percentage value. The lowest band starts at 0, so
 * every input resolves to a grade; the fallback exists only to satisfy the
 * compiler if the scale is ever edited to not reach 0.
 */
export function getGradeFromPercentage(percentage: number): GradeResult {
  const clamped = Math.max(0, Math.min(100, percentage));
  for (const entry of GRADING_SCALE) {
    // Weighted sums can put an exact boundary a few floating-point units below it.
    if (clamped + 1e-10 >= entry.min) {
      return { grade: entry.grade, gpa: entry.gpa, description: entry.description };
    }
  }
  const lowest = GRADING_SCALE[GRADING_SCALE.length - 1];
  return { grade: lowest.grade, gpa: lowest.gpa, description: lowest.description };
}

/**
 * Calculate percentage from marks
 */
export function calculatePercentage(obtained: number, fullMarks: number): number {
  if (fullMarks === 0) return 0;
  return (obtained / fullMarks) * 100;
}

/**
 * Calculate weighted percentage using percentage-first method
 * Each term's marks are converted to percentage first, then weightage is applied.
 */
export function calculateWeightedPercentage(
  termResults: { obtained: number; fullMarks: number; weightage: number }[]
): number {
  let weighted = 0;
  for (const term of termResults) {
    const pct = calculatePercentage(term.obtained, term.fullMarks);
    weighted += pct * (term.weightage / 100);
  }
  return weighted;
}

/**
 * Overall GPA, weighted by each subject's credit hour — the report card's Grade Points
 * Average. Every band in GRADING_SCALE carries a grade point, so in practice no subject is
 * skipped; the null handling guards callers that pass an ungraded subject through. If
 * nothing is graded there is no GPA.
 */
export function calculateOverallGpaWeighted(
  subjects: { gpa: number | null; creditHour: number }[]
): number | null {
  const graded = subjects.filter(
    (s): s is { gpa: number; creditHour: number } => s.gpa !== null && s.creditHour > 0
  );
  if (graded.length === 0) return null;
  const totalCreditHours = graded.reduce((acc, s) => acc + s.creditHour, 0);
  if (totalCreditHours === 0) return null;
  const weightedSum = graded.reduce((acc, s) => acc + s.gpa * s.creditHour, 0);
  return parseFloat((weightedSum / totalCreditHours).toFixed(2));
}

interface GradingSubject {
  id: string;
  name: string;
  fullTheoryMarks: number;
  fullPracticalMarks: number;
  creditHour: number;
  isOptional: boolean;
}

interface SubjectMark {
  subjectId: string;
  examTypeId: string;
  theoryMarks: number | null;
  practicalMarks: number | null;
  isAbsent: boolean;
}

export function isMarkComplete(
  mark: Pick<SubjectMark, "isAbsent" | "theoryMarks" | "practicalMarks"> | undefined,
  fullPracticalMarks: number,
): boolean {
  return !!mark && (mark.isAbsent || (mark.theoryMarks != null && (fullPracticalMarks === 0 || mark.practicalMarks != null)));
}

/** Assemble an annual result for the individual report and the class grade sheet. */
export function calculateAnnualResult(
  subjects: GradingSubject[],
  marks: SubjectMark[],
  policies: { examTypeId: string; weightagePercent: number }[],
  electives: ReadonlySet<string>,
) {
  const terms = policies.filter((policy) => policy.weightagePercent > 0);
  const marksByExamAndSubject = new Map(marks.map((mark) => [`${mark.examTypeId}/${mark.subjectId}`, mark]));
  const results = subjects
    .filter((subject) => !subject.isOptional || electives.has(subject.id))
    .map((subject) => {
      const hasPractical = subject.fullPracticalMarks > 0;
      const fullMarks = subject.fullTheoryMarks + subject.fullPracticalMarks;
      const termMarks = terms.map((term) => ({
        weightage: term.weightagePercent,
        mark: marksByExamAndSubject.get(`${term.examTypeId}/${subject.id}`),
      }));
      const notEntered = !terms.length || termMarks.some(({ mark }) => !isMarkComplete(mark, subject.fullPracticalMarks));
      const isAbsent = !notEntered && termMarks.every(({ mark }) => mark?.isAbsent);

      const weighted = (fullMarks: number, getMarks: (mark: SubjectMark) => number) =>
        calculateWeightedPercentage(termMarks.map(({ mark, weightage }) => ({
          obtained: mark && !mark.isAbsent ? getMarks(mark) : 0,
          fullMarks,
          weightage,
        })));

      const percentage = notEntered ? null : weighted(fullMarks, (mark) =>
        (mark.theoryMarks ?? 0) + (hasPractical ? mark.practicalMarks ?? 0 : 0));
      const final = percentage === null ? null : getGradeFromPercentage(percentage);
      return {
        subjectId: subject.id,
        subjectName: subject.name,
        fullMarks,
        creditHour: subject.creditHour,
        weightedPercentage: percentage === null ? null : Number(percentage.toFixed(1)),
        theoryGrade: notEntered ? "—" : getGradeFromPercentage(weighted(subject.fullTheoryMarks, (mark) => mark.theoryMarks ?? 0)).grade,
        practicalGrade: !hasPractical ? null : notEntered ? "—" :
          getGradeFromPercentage(weighted(subject.fullPracticalMarks, (mark) => mark.practicalMarks ?? 0)).grade,
        finalGrade: final?.grade ?? "—",
        gradePoint: final?.gpa ?? null,
        isAbsent,
        notEntered,
      };
    });

  const incomplete = results.some((subject) => subject.notEntered || subject.isAbsent);
  return {
    subjects: results,
    incomplete,
    overallGpa: incomplete ? null :
      calculateOverallGpaWeighted(results.map((subject) => ({ gpa: subject.gradePoint, creditHour: subject.creditHour }))),
  };
}
