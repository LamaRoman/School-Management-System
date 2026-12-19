import type { Prisma } from "@prisma/client";
import { NotFoundError } from "../../errors/NotFoundError";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import {
verifyExamType,
verifyGrade,
verifySubjectInGrade,
verifySubjectsInGrade,
verifyExamTypeInYear,
} from "../schools/schoolScope";
import type { z } from "zod";
import * as validation from "./examRoutine.validation";
import * as repository from "./examRoutine.repository";

/**
 * A routine entry is reachable only through its grade's academic year, so this
 * is the tenancy check for the by-id handlers. They previously took the id
 * straight from the URL into `update`/`delete`, which let an admin of one
 * school edit or delete any other school's printed exam routine.
 */
async function findRoutineInSchool(id: string, schoolId: string) {
  const routine = await repository.findInSchool(id, schoolId);
  if (!routine) throw new NotFoundError("Exam routine entry not found or access denied");
  return routine;
}

export async function list(schoolId: string, query: Record<string, unknown>) {
  const { examTypeId, gradeId } = query;
  if (examTypeId) await verifyExamType(String(examTypeId), schoolId);
  if (gradeId) await verifyGrade(String(gradeId), schoolId);
  const where: Prisma.ExamRoutineWhereInput = {};
  if (examTypeId) where.examTypeId = String(examTypeId);
  if (gradeId) where.gradeId = String(gradeId);

  const routines = await repository.list(where);

  return routines;
}

export async function create(schoolId: string, body: z.infer<typeof validation.createSchema>) {
  const data = body;

  await verifyExamType(data.examTypeId, schoolId);
  const grade = await verifyGrade(data.gradeId, schoolId);
  // `@@unique([examTypeId, gradeId, subjectId])` will happily persist a
  // mismatched trio, and it prints on the routine handed to students.
  await verifySubjectInGrade(data.subjectId, data.gradeId);
  await verifyExamTypeInYear(data.examTypeId, grade.academicYearId);

  const routine = await repository.create(data);

  return routine;
}

export async function createBulk(schoolId: string, body: z.infer<typeof validation.createBulkSchema>) {
  const { examTypeId, gradeId, entries } = body;

  await verifyExamType(examTypeId, schoolId);
  const grade = await verifyGrade(gradeId, schoolId);
  // Whole batch or nothing — the delete below wipes the grade's existing
  // routine, so a batch that fails halfway would leave it with no routine at
  // all.
  await verifySubjectsInGrade(entries.map((e) => e.subjectId), gradeId);
  await verifyExamTypeInYear(examTypeId, grade.academicYearId);

  const created = await repository.replaceEntries(examTypeId, gradeId, entries.map(entry => ({
    subjectId: entry.subjectId,
    examDate: entry.examDate,
    dayName: entry.dayName || null,
    startTime: entry.startTime || null,
    endTime: entry.endTime || null,
  })));
  return { message: `${created} exam routine entries saved` };
}

export async function update(schoolId: string, params: { id: string }, body: z.infer<typeof validation.updateSchema>) {
  const data = body;

  await findRoutineInSchool(params.id, schoolId);

  const routine = await repository.update(schoolId, params.id, data);

  return routine;
}

export async function remove(schoolId: string, params: { id: string }) {
  await findRoutineInSchool(params.id, schoolId);

  await repository.remove(schoolId, params.id);
  return { message: "Exam routine entry deleted" };
}

export async function copy(schoolId: string, body: z.infer<typeof validation.copySchema>) {
  const { examTypeId, sourceGradeId, targetGradeId } = body;

  await verifyExamType(examTypeId, schoolId);
  const sourceGrade = await verifyGrade(sourceGradeId, schoolId);
  const targetGrade = await verifyGrade(targetGradeId, schoolId);
  // The subjects here are resolved by name within the target grade, so they
  // can't cross a grade boundary — but the exam type still can cross a year.
  await verifyExamTypeInYear(examTypeId, sourceGrade.academicYearId);
  await verifyExamTypeInYear(examTypeId, targetGrade.academicYearId);

  const sourceEntries = await repository.listSourceEntries(examTypeId, sourceGradeId);

  if (sourceEntries.length === 0) {
    throw new BusinessRuleError("No routine entries found in source grade");
  }

  // Get target grade subjects to match by name
  const targetSubjects = await repository.listTargetSubjects(targetGradeId);

  const targetSubjectMap = new Map(targetSubjects.map((s) => [s.name.toLowerCase(), s.id]));

  const entries = sourceEntries.flatMap(entry => {
    const subjectId = targetSubjectMap.get(entry.subject.name.toLowerCase());
    return subjectId ? [{
      subjectId, examDate: entry.examDate, dayName: entry.dayName, startTime: entry.startTime, endTime: entry.endTime,
    }] : [];
  });
  const copied = await repository.replaceEntries(examTypeId, targetGradeId, entries);
  return { message: `Copied ${copied} entries to target grade` };
}
