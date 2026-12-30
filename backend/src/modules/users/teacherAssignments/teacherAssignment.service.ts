import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { ForbiddenError } from "../../../errors/ForbiddenError";
import { NotFoundError } from "../../../errors/NotFoundError";
import { verifySection, verifySubjectInSection, verifySubjectsInGrade, verifyTeacher } from "../../schools/schoolScope";
import * as assignmentsRepository from "./teacherAssignment.repository";
import type { CreateTeacherAssignment, CreateSubjectAssignments, TeacherAssignmentQuery } from "./teacherAssignment.validation";

const classTeacherTaken = "This section already has a class teacher. Remove the existing one first.";

export function list(schoolId: string, filters: TeacherAssignmentQuery) {
  return assignmentsRepository.list(schoolId, filters);
}

export async function requireLinkedTeacher(userId: string) {
  const teacherId = await assignmentsRepository.findLinkedTeacherId(userId);
  if (!teacherId) throw new ForbiddenError("No teacher profile linked to this account");
  return teacherId;
}

export async function listMine(schoolId: string, teacherId: string) {
  const assignments = await assignmentsRepository.listForTeacher(schoolId, teacherId);

  // Collapse repeats. The table's unique key includes a nullable subjectId, and Postgres treats
  // NULLs as distinct, so nothing stops two class-teacher rows for the same teacher + section
  // (e.g. a double-submitted form). One section is one card on every screen, so show it once;
  // if one of the rows is permanent, prefer it over a temporary one.
  const seen = new Map<string, (typeof assignments)[number]>();
  for (const a of assignments) {
    const key = `${a.isClassTeacher ? "ct" : "sub"}:${a.sectionId}:${a.isClassTeacher ? "" : a.subjectId}`;
    const prev = seen.get(key);
    if (!prev || (prev.isTemporary && !a.isTemporary)) seen.set(key, a);
  }
  const unique = [...seen.values()];

  // Separate class teacher sections from subject assignments
  const classTeacherSections = unique
    .filter((a) => a.isClassTeacher)
    .map((a) => ({
      assignmentId: a.id,
      sectionId: a.sectionId,
      sectionName: a.section.name,
      gradeId: a.section.grade.id,
      gradeName: a.section.grade.name,
      academicYearId: a.section.grade.academicYearId,
      isTemporary: a.isTemporary,
      expiresAt: a.expiresAt,
    }));

  const subjectAssignments = unique
    .filter((a) => !a.isClassTeacher && a.subject)
    .map((a) => ({
      assignmentId: a.id,
      sectionId: a.sectionId,
      sectionName: a.section.name,
      gradeId: a.section.grade.id,
      gradeName: a.section.grade.name,
      academicYearId: a.section.grade.academicYearId,
      subjectId: a.subject!.id,
      subjectName: a.subject!.name,
      fullTheoryMarks: a.subject!.fullTheoryMarks,
      fullPracticalMarks: a.subject!.fullPracticalMarks,
      isTemporary: a.isTemporary,
      expiresAt: a.expiresAt,
    }));

  return { teacherId, classTeacherSections, subjectAssignments };
}

export async function create(schoolId: string, input: CreateTeacherAssignment) {
  const { teacherId, sectionId, subjectId, subjectIds = [], isClassTeacher, isTemporary, expiresAt } = input;
  await verifyTeacher(teacherId, schoolId);
  const section = await verifySection(sectionId, schoolId);

  if (isClassTeacher) {
    const existing = await assignmentsRepository.findSectionClassTeacher(sectionId);
    if (existing?.teacherId === teacherId) {
      throw new BusinessRuleError("This teacher is already the class teacher for this section.");
    }
    if (existing) throw new BusinessRuleError(classTeacherTaken);
    if (subjectIds.length) {
      await verifySubjectsInGrade(subjectIds, section.gradeId);
      if (await assignmentsRepository.findAnySubjectAssignment(teacherId, sectionId, subjectIds)) {
        throw new BusinessRuleError("This teacher is already assigned to one of the selected subjects. No assignments were saved.");
      }
    }
  } else if (subjectId) {
    await verifySubjectInSection(subjectId, sectionId);
    if (await assignmentsRepository.findSubjectAssignment(teacherId, sectionId, subjectId)) {
      throw new BusinessRuleError("This teacher is already assigned to this subject for this section.");
    }
  }

  try {
    if (isClassTeacher && subjectIds.length) {
      const [classAssignment] = await assignmentsRepository.createClassWithSubjects(schoolId, {
        teacherId, sectionId, isTemporary, expiresAt: expiresAt ? new Date(expiresAt) : null,
      }, subjectIds);
      return classAssignment;
    }
    return await assignmentsRepository.create(schoolId, {
      teacherId, sectionId, subjectId: isClassTeacher ? null : subjectId || null, isClassTeacher, isTemporary,
      expiresAt: expiresAt ? new Date(expiresAt) : null,
    });
  } catch (error) {
    // The partial unique index also guards against concurrent class-teacher requests.
    if (isClassTeacher && assignmentsRepository.isUniqueConstraintError(error)) {
      throw new BusinessRuleError(subjectIds.length ? "A class or selected subject assignment already exists. No assignments were saved." : classTeacherTaken);
    }
    throw error;
  }
}

export async function createSubjects(schoolId: string, input: CreateSubjectAssignments) {
  const { teacherId, sectionId, subjectIds, isTemporary, expiresAt } = input;
  await verifyTeacher(teacherId, schoolId);
  const section = await verifySection(sectionId, schoolId);
  await verifySubjectsInGrade(subjectIds, section.gradeId);
  const duplicateMessage = "This teacher is already assigned to one of the selected subjects. No assignments were saved.";
  if (await assignmentsRepository.findAnySubjectAssignment(teacherId, sectionId, subjectIds)) {
    throw new BusinessRuleError(duplicateMessage);
  }
  try {
    return await assignmentsRepository.createSubjects(schoolId, {
      teacherId, sectionId, isTemporary, expiresAt: expiresAt ? new Date(expiresAt) : null,
    }, subjectIds);
  } catch (error) {
    if (assignmentsRepository.isUniqueConstraintError(error)) throw new BusinessRuleError(duplicateMessage);
    throw error;
  }
}

export async function remove(schoolId: string, id: string) {
  if (!await assignmentsRepository.find(schoolId, id)) throw new NotFoundError("Assignment not found");
  await assignmentsRepository.remove(schoolId, id);
}

export async function revoke(schoolId: string, id: string) {
  const assignment = await assignmentsRepository.find(schoolId, id);
  if (!assignment) throw new NotFoundError("Assignment not found");
  if (!assignment.isTemporary) throw new BusinessRuleError("Can only revoke temporary assignments");
  await assignmentsRepository.remove(schoolId, id, true);
}
