import { BusinessRuleError } from "../../errors/BusinessRuleError";
import type { AuthPayload } from "../auth/auth";
import { assertSectionOwnership } from "../exams/results/resultStatus.service";
import { verifyAcademicYear, verifyExamType, verifyGrade, verifySection, verifyStudent } from "../schools/schoolScope";
import * as observations from "./observation.repository";
import type { BulkCategories, CreateCategory, SaveResults, UpdateCategory } from "./observation.validation";

type Actor = Pick<AuthPayload, "userId" | "role">;

export async function listCategories(schoolId: string, gradeId: string) {
  await verifyGrade(gradeId, schoolId);
  return observations.listCategories(schoolId, gradeId);
}

export async function createCategory(schoolId: string, input: CreateCategory) {
  await verifyGrade(input.gradeId, schoolId);
  return observations.createCategory(schoolId, input);
}

export async function createCategories(schoolId: string, { gradeId, categories }: BulkCategories) {
  await verifyGrade(gradeId, schoolId);
  return observations.createCategories(schoolId, categories.map((category, index) => ({
    ...category,
    gradeId,
    nameNp: category.nameNp || null,
    displayOrder: category.displayOrder || index,
  })));
}

export function requireCategory(schoolId: string, id: string) {
  return observations.findCategory(schoolId, id);
}

export function updateCategory(schoolId: string, id: string, input: UpdateCategory) {
  return observations.updateCategory(schoolId, id, input);
}

export async function deactivateCategory(schoolId: string, id: string) {
  await requireCategory(schoolId, id);
  await observations.updateCategory(schoolId, id, { isActive: false });
}

export async function listResults(schoolId: string, sectionId: string, examTypeId: string) {
  await verifySection(sectionId, schoolId);
  await verifyExamType(examTypeId, schoolId);
  const { gradeId } = await observations.findSectionGrade(schoolId, sectionId);
  const categories = await observations.listCategories(schoolId, gradeId);
  const students = await observations.listStudents(schoolId, sectionId);
  const results = await observations.listResults(examTypeId, students.map(student => student.id), categories.map(category => category.id));

  const resultMap: Record<string, Record<string, string>> = {};
  for (const result of results) {
    if (!resultMap[result.studentId]) resultMap[result.studentId] = {};
    resultMap[result.studentId][result.categoryId] = result.grade;
  }
  return {
    categories,
    students: students.map(student => ({ ...student, grades: resultMap[student.id] || {} })),
  };
}

export async function saveResults(schoolId: string, user: Actor, input: SaveResults) {
  const { examTypeId, academicYearId, entries } = input;
  const examType = await verifyExamType(examTypeId, schoolId);
  await verifyAcademicYear(academicYearId, schoolId);
  if (examType.academicYearId !== academicYearId) {
    throw new BusinessRuleError("Exam type does not belong to this academic year");
  }

  const studentIds = [...new Set(entries.map(entry => entry.studentId))];
  if (await observations.countStudents(schoolId, studentIds) !== studentIds.length) {
    throw new BusinessRuleError("One or more students do not belong to this school");
  }

  if (user.role === "TEACHER") {
    // A batch can span multiple sections, each requiring class-teacher access.
    const sections = await observations.listStudentSections(schoolId, studentIds);
    for (const { sectionId } of sections) {
      await assertSectionOwnership(user.userId, user.role, sectionId, "grade this section");
    }
  }

  const categoryIds = [...new Set(entries.map(entry => entry.categoryId))];
  if (await observations.countCategories(schoolId, categoryIds) !== categoryIds.length) {
    throw new BusinessRuleError("One or more observation categories do not belong to this school");
  }

  await observations.upsertResults(input);
}

export async function getStudentResults(schoolId: string, studentId: string, examTypeId: string) {
  await verifyStudent(studentId, schoolId);
  const student = await observations.findStudentGrade(schoolId, studentId);
  const categories = await observations.listCategories(schoolId, student.section.gradeId);
  if (categories.length === 0) return null;

  const results = await observations.listResults(examTypeId, [studentId], categories.map(category => category.id));
  return categories.map(category => ({
    categoryName: category.name,
    categoryNameNp: category.nameNp,
    grade: results.find(result => result.categoryId === category.id)?.grade || "—",
  }));
}
