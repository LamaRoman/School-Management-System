import { BusinessRuleError } from "../../errors/BusinessRuleError";

type Query = Record<string, unknown>;

function optionalText(value: unknown) {
  return value ? String(value) : undefined;
}

export function gradeSheetTermQuery({ sectionId, examTypeId, academicYearId }: Query) {
  if (!sectionId || !examTypeId || !academicYearId) {
    throw new BusinessRuleError("sectionId, examTypeId, and academicYearId are required");
  }
  return { sectionId: String(sectionId), examTypeId: String(examTypeId), academicYearId: String(academicYearId) };
}

export function gradeSheetFinalQuery({ sectionId, academicYearId }: Query) {
  if (!sectionId || !academicYearId) throw new BusinessRuleError("sectionId and academicYearId are required");
  return { sectionId: String(sectionId), academicYearId: String(academicYearId) };
}

export function marksQuery({ sectionId, subjectId, examTypeId, studentId }: Query) {
  return {
    sectionId: optionalText(sectionId), subjectId: optionalText(subjectId),
    examTypeId: optionalText(examTypeId), studentId: optionalText(studentId),
  };
}

export function seatingQuery({ examTypeId, academicYearId }: Query) {
  if (!examTypeId || !academicYearId) throw new BusinessRuleError("examTypeId and academicYearId are required");
  return { examTypeId: String(examTypeId), academicYearId: String(academicYearId) };
}

export function examRoutineQuery({ examTypeId, gradeId }: Query) {
  return { examTypeId: optionalText(examTypeId), gradeId: optionalText(gradeId) };
}

export function examTypeQuery({ academicYearId }: Query) {
  return { academicYearId: optionalText(academicYearId) };
}

export function gradingPolicyQuery({ gradeId }: Query) {
  return { gradeId: optionalText(gradeId) };
}
