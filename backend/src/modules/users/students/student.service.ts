import NepaliDate from "nepali-date-converter";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { ForbiddenError } from "../../../errors/ForbiddenError";
import logger from "../../../utils/logger";
import type { AuthPayload } from "../../auth/auth";
import { verifySection, verifyStudent, verifySubject } from "../../schools/schoolScope";
import { deleteStudentPhoto, uploadStudentPhoto, validateStudentPhoto, privateMediaDataUri } from "../../upload/upload.service";
import * as students from "./student.repository";
import { profileFieldNames, profileFieldsFrom, withoutProfileFields } from "./studentProfileFields";
import type { AssignRolls, BulkStudents, CreateStudent, StudentQuery, UpdateStudent } from "./student.validation";

type Actor = Pick<AuthPayload, "userId" | "role">;


async function authorizeForSection(user: Actor, sectionId: string) {
  if (user.role === "ADMIN") return;
  if (user.role !== "TEACHER") throw new ForbiddenError("Not authorized");

  const teacherId = await students.findTeacherId(user.userId);
  if (!teacherId) throw new ForbiddenError("Teacher record not found for this user");
  if (!await students.hasAssignment(teacherId, sectionId, true)) {
    throw new ForbiddenError("You can only manage students in your assigned section");
  }
}

async function authorizeStudentRead(user: Actor, sectionId: string) {
  if (user.role === "ADMIN" || user.role === "ACCOUNTANT") return;
  if (user.role !== "TEACHER") throw new ForbiddenError("Not authorized");

  const teacherId = await students.findTeacherId(user.userId);
  if (!teacherId) throw new ForbiddenError("Teacher record not found");
  if (!await students.hasAssignment(teacherId, sectionId)) {
    throw new ForbiddenError("You can only view students in your assigned sections");
  }
}

export async function list(schoolId: string, user: Actor, query: StudentQuery) {
  const { sectionId, gradeId, search, subjectId, page, limit, status: deactivated } = query;
  if (deactivated && !["ADMIN", "ACCOUNTANT"].includes(user.role)) throw new ForbiddenError("Only school administrators and accountants can list deactivated students");
  if (sectionId !== undefined) await verifySection(sectionId, schoolId);

  // Only elective rosters are restricted to enrolled students.
  let electiveId: string | undefined;
  if (subjectId !== undefined) {
    await verifySubject(subjectId, schoolId);
    if ((await students.findSubject(schoolId, subjectId)).isOptional) electiveId = subjectId;
  }

  let allowedSections: string[] | undefined;
  if (user.role === "TEACHER") {
    const teacherId = await students.findTeacherId(user.userId);
    if (!teacherId) return null;
    const assigned = await students.listAssignedSectionIds(teacherId);
    if (sectionId !== undefined && !assigned.includes(sectionId)) {
      throw new ForbiddenError("You can only view students in your assigned sections");
    }
    if (sectionId === undefined) allowedSections = assigned;
  }

  const [rows, total] = await students.list(schoolId, {
    sectionId, allowedSections, gradeId, search, electiveId, deactivated,
    includeProfileFields: user.role === "ADMIN" || user.role === "ACCOUNTANT",
  }, page, limit);
  return { rows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

export function requireStudent(schoolId: string, id: string) {
  return verifyStudent(id, schoolId);
}

export async function get(schoolId: string, user: Actor, id: string) {
  await requireStudent(schoolId, id);
  const student = await students.findDetail(schoolId, id);
  await authorizeStudentRead(user, student.sectionId);
  return { ...(user.role === "TEACHER" ? withoutProfileFields(student) : student), photo: await privateMediaDataUri(student.photo, schoolId, "students") };
}

export async function listOptionalSubjects(schoolId: string, user: Actor, id: string) {
  await requireStudent(schoolId, id);
  const student = await students.findPlacement(schoolId, id);
  await authorizeStudentRead(user, student.sectionId);
  const [offered, enrolled] = await students.listOptionalSubjects(student.section.gradeId, id);
  const enrolledIds = new Set(enrolled.map(row => row.subjectId));
  return offered.map(subject => ({ ...subject, isEnrolled: enrolledIds.has(subject.id) }));
}

export async function replaceOptionalSubjects(schoolId: string, id: string, subjectIds: string[]) {
  const student = await students.findPlacement(schoolId, id);
  const { gradeId } = student.section;
  if (subjectIds.length > 0) {
    const valid = await students.countOptionalSubjects(gradeId, subjectIds);
    if (valid !== new Set(subjectIds).size) {
      throw new BusinessRuleError("One or more subjects are not optional subjects of this student's grade");
    }
  }
  await students.replaceOptionalSubjects(id, gradeId, subjectIds);
  return { studentId: id, subjectIds };
}

export async function create(schoolId: string, userId: string, { photo, ...input }: CreateStudent) {
  await verifySection(input.sectionId, schoolId);
  const section = await students.findSection(schoolId, input.sectionId);
  if (photo) await validateStudentPhoto(photo);

  let student = await students.create(schoolId, input);
  if (photo) {
    const upload = await uploadStudentPhoto(photo, schoolId, student.id);
    student = await students.update(schoolId, student.id, { photo: upload.url });
  }

  // Direct creation has historically recorded the admission on a best-effort basis.
  try {
    const todayBS = new NepaliDate().format("YYYY/MM/DD");
    await students.recordAdmission({
      studentId: student.id,
      studentName: student.name,
      studentNameNp: student.nameNp || null,
      dateOfBirth: student.dateOfBirth || null,
      gender: student.gender || null,
      fatherName: student.fatherName || null,
      motherName: student.motherName || null,
      guardianName: student.guardianName || null,
      guardianPhone: student.guardianPhone || null,
      ...profileFieldsFrom(student),
      address: student.address || null,
      applyingForGradeId: section.grade.id,
      academicYearId: section.grade.academicYearId,
      status: "ENROLLED",
      appliedDate: todayBS,
      reviewedById: userId,
      reviewedDate: todayBS,
      remarks: "Added directly by admin",
    });
  } catch (err) {
    logger.error({ err }, "Failed to auto-create admission record");
  }
  return { ...student, photo: photo || await privateMediaDataUri(student.photo, schoolId, "students") };
}

export async function createBulk(schoolId: string, user: Actor, input: BulkStudents) {
  await verifySection(input.sectionId, schoolId);
  await authorizeForSection(user, input.sectionId);
  // Validate the entire import before writing any rows.
  for (const row of input.students) if (row.photo) await validateStudentPhoto(row.photo);
  return students.createBulk(schoolId, input);
}

export async function update(schoolId: string, user: Actor, id: string, input: UpdateStudent) {
  const student = await students.find(schoolId, id);
  if (user.role !== "ACCOUNTANT") await authorizeForSection(user, student.sectionId);
  if (input.isActive !== undefined && input.isActive !== student.isActive) throw new ForbiddenError("Use the accountant’s student status actions to change activation.");
  if (user.role === "ACCOUNTANT" && (input.rollNo !== undefined || input.sectionId !== undefined)) throw new ForbiddenError("Use Admissions to transfer or change student placement.");

  if (user.role === "TEACHER" && profileFieldNames.some(key => input[key] !== undefined))
    throw new ForbiddenError("Only school office staff can edit these student profile fields");
  const { photo, sectionId, isActive: _isActive, ...fields } = input;
  const destination = user.role === "TEACHER" ? undefined : sectionId;
  if (destination) {
    await verifySection(destination, schoolId);
    if (destination !== student.sectionId) throw new ForbiddenError("Use Admissions to transfer or re-enroll a student.");
  }

  // Older clients may echo a stored URL or legacy image when editing other fields.
  let replacement: string | null | undefined;
  if (photo !== undefined && photo !== student.photo) {
    if (photo) {
      await validateStudentPhoto(photo);
      replacement = (await uploadStudentPhoto(photo, schoolId, id)).url;
    } else {
      replacement = null;
    }
  }
  const updated = await students.update(schoolId, id, { ...fields, photo: replacement });
  if (replacement !== undefined && student.photo && student.photo !== replacement) {
    await deleteStudentPhoto(student.photo, schoolId);
  }
  return { ...(user.role === "TEACHER" ? withoutProfileFields(updated) : updated), photo: replacement !== undefined ? photo || null : await privateMediaDataUri(updated.photo, schoolId, "students") };
}

export async function assignRolls(schoolId: string, user: Actor, { sectionId, assignments }: AssignRolls) {
  await verifySection(sectionId, schoolId);
  await authorizeForSection(user, sectionId);
  const studentIds = assignments.map(assignment => assignment.studentId);
  const sectionStudents = await students.listInSection(sectionId, studentIds);
  if (sectionStudents.length !== studentIds.length) {
    throw new BusinessRuleError("Some students do not belong to this section");
  }

  const byRoll = new Map<number, string[]>();
  for (const { rollNo, studentId } of assignments) {
    byRoll.set(rollNo, [...(byRoll.get(rollNo) ?? []), studentId]);
  }
  const repeated = [...byRoll].find(([, ids]) => ids.length > 1);
  if (repeated) {
    const names = new Map(sectionStudents.map(student => [student.id, student.name]));
    const [roll, ids] = repeated;
    throw new BusinessRuleError(`Roll ${roll} is given to more than one student: ${ids.map(id => names.get(id)).join(", ")}`);
  }

  const holders = await students.findOtherRollHolders(sectionId, studentIds, [...byRoll.keys()]);
  const activeHolder = holders.find(holder => holder.isActive);
  if (activeHolder) {
    throw new BusinessRuleError(`Roll ${activeHolder.rollNo} already belongs to ${activeHolder.name}, who is not in this list`);
  }

  // Clear rolls before assigning the new numbers, so swaps stay atomic.
  await students.assignRolls(sectionId, assignments, [...studentIds, ...holders.map(holder => holder.id)]);
}

export async function deactivate(schoolId: string, id: string) {
  await requireStudent(schoolId, id);
  await students.update(schoolId, id, { isActive: false });
}

export async function reactivate(schoolId: string, id: string) {
  await requireStudent(schoolId, id);
  await students.update(schoolId, id, { isActive: true });
}

export { getDeleteImpact, remove } from "./studentArchive.service";
