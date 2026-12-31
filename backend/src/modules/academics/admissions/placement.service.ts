import { profileFieldsFrom } from "../../users/students/studentProfileFields";
import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { ConflictError } from "../../../errors/ConflictError";
import { NotFoundError } from "../../../errors/NotFoundError";
import { todayInNepalBS } from "../../fees/payments/feeReceiptDate.service";
import { nepaliMonths } from "../../fees/billing/feeObligations.service";
import { inSchoolTransaction } from "../../schools/schoolTransaction";
import { lockBooks } from "../../accounting/accounting.service";

const selection = { id: true, name: true, rollNo: true, sectionId: true, isActive: true, status: true,
  section: { select: { id: true, name: true, grade: { select: { id: true, name: true, displayOrder: true, academicYear: { select: { id: true, yearBS: true, isActive: true } } } } } },
} as const;
const scope = (schoolId: string) => ({ archivedAt: null, section: { grade: { academicYear: { schoolId } } } });
const active = { isActive: true, status: "ACTIVE" as const };
type Client = Prisma.TransactionClient;
type Mode = "transfer" | "returning";

type GradeOption = { id: string; name: string; displayOrder: number };
function returningOptions(source: GradeOption, target: GradeOption[]) {
  // Display order is the school's grade progression. Match the label as well for
  // repeating, and never skip an unconfigured grade or allow an arbitrary jump.
  const same = target.find(g => g.name.trim().toLowerCase() === source.name.trim().toLowerCase());
  const expectedOrder = (same?.displayOrder ?? source.displayOrder) + 1;
  const candidates = target.filter(g => g.displayOrder === expectedOrder);
  const next = candidates.length === 1 && candidates[0].id !== same?.id ? candidates[0] : null;
  return { nextGrade: next ?? null, sameGrade: same ?? null };
}

export async function listPlacements(schoolId: string, mode: Mode, search: string) {
  const year = await prisma.academicYear.findFirst({ where: { schoolId, isActive: true }, select: { id: true, yearBS: true, grades: { select: { id: true, name: true, displayOrder: true } } } });
  if (!year) return [];
  const rows = await prisma.student.findMany({ where: { ...active,
    section: { grade: { academicYear: mode === "transfer" ? { schoolId, id: year.id } : { schoolId, isActive: false, yearBS: { lt: year.yearBS } } } },
    ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
  }, select: selection, orderBy: [{ name: "asc" }, { id: "asc" }], take: 50 });
  return rows.map(row => ({ ...row, ...(mode === "returning" ? returningOptions(row.section.grade, year.grades) : {}) }));
}

/** Name search deliberately returns all relevant same-school matches rather than
 * guessing whether two people with the same name are the same student. */
export async function findAdmissionMatches(schoolId: string, search: string) {
  const year = await prisma.academicYear.findFirst({ where: { schoolId, isActive: true }, select: { id: true, yearBS: true, grades: { select: { id: true, name: true, displayOrder: true } } } });
  const [students, applications] = await Promise.all([
    prisma.student.findMany({ where: { ...scope(schoolId), name: { contains: search, mode: "insensitive" } },
      select: { ...selection, dateOfBirth: true, guardianName: true, fatherName: true, motherName: true },
      orderBy: [{ name: "asc" }, { id: "asc" }], take: 51 }),
    year ? prisma.admission.findMany({ where: { academicYearId: year.id, academicYear: { schoolId }, applyingForGrade: { academicYearId: year.id, academicYear: { schoolId } },
      status: { in: ["PENDING", "APPROVED"] }, studentName: { contains: search, mode: "insensitive" } },
      select: { id: true, studentName: true, status: true, dateOfBirth: true, guardianName: true, fatherName: true, motherName: true, applyingForGrade: { select: { name: true } } },
      orderBy: [{ studentName: "asc" }, { id: "asc" }], take: 51 }) : Promise.resolve([]),
  ]);
  const yearIds = [...new Set(students.map(row => row.section.grade.academicYear.id))];
  const maxOrders = await prisma.grade.groupBy({ by: ["academicYearId"], where: { academicYearId: { in: yearIds }, academicYear: { schoolId } }, _max: { displayOrder: true } });
  const maxByYear = new Map(maxOrders.map(row => [row.academicYearId, row._max.displayOrder]));
  const currentMax = year?.grades.length ? Math.max(...year.grades.map(g => g.displayOrder)) : null;
  const matches = students.slice(0, 50).map(row => {
    const { guardianName, fatherName, motherName, ...record } = row;
    const source = row.section.grade;
    const options = year ? returningOptions(source, year.grades) : { nextGrade: null, sameGrade: null };
    const older = !!year && !source.academicYear.isActive && /^\d{4}$/.test(source.academicYear.yearBS) && /^\d{4}$/.test(year.yearBS) && Number(source.academicYear.yearBS) < Number(year.yearBS);
    const graduated = older && !options.nextGrade && !!options.sameGrade && maxByYear.get(source.academicYear.id) === source.displayOrder && currentMax === options.sameGrade.displayOrder;
    const classification = row.status === "GRADUATED" ? "GRADUATED" : !row.isActive || row.status !== "ACTIVE" ? "INACTIVE" :
      source.academicYear.id === year?.id ? "ENROLLED" : graduated ? "COMPLETED_HIGHEST_GRADE" : older ? "RETURNING" : "UNAVAILABLE";
    // Completed highest grade is derived from the configured progression, not a
    // mass update. A still-active historical record can be re-enrolled to repeat.
    const canReenroll = (classification === "RETURNING" || classification === "COMPLETED_HIGHEST_GRADE") && !!(options.sameGrade || options.nextGrade);
    return { ...record, guardianName: guardianName || fatherName || motherName || null, classification, canReenroll, ...(canReenroll ? options : {nextGrade:null,sameGrade:null}) };
  });
  return { students: matches, applications: applications.slice(0,50).map(({ guardianName, fatherName, motherName, ...record }) => ({ ...record, guardianName: guardianName || fatherName || motherName || null })), hasMore: students.length > 50 || applications.length > 50 };
}

async function verifyMove(tx: Client, schoolId: string, studentId: string, sectionId: string, mode: Mode) {
  const student = await tx.student.findFirst({ where: { id: studentId, ...scope(schoolId), ...active }, select: selection });
  if (!student) throw new NotFoundError("Student not found or access denied");
  const section = await tx.section.findFirst({ where: { id: sectionId, grade: { academicYear: { schoolId, isActive: true } } }, include: { grade: { include: { academicYear: true } } } });
  if (!section) throw new NotFoundError("Section not found in the active academic year");
  const source = student.section.grade;
  if (mode === "transfer") {
    if (!source.academicYear.isActive || section.gradeId !== source.id || section.id === student.sectionId) {
      throw new BusinessRuleError("Section transfers must stay within the student's current grade and active academic year.");
    }
  } else {
    if (source.academicYear.isActive || !/^\d{4}$/.test(source.academicYear.yearBS) || !/^\d{4}$/.test(section.grade.academicYear.yearBS) || Number(section.grade.academicYear.yearBS) <= Number(source.academicYear.yearBS)) throw new BusinessRuleError("This student is already enrolled in the current year, or the destination is not a later year.");
    const grades = await tx.grade.findMany({ where: { academicYearId: section.grade.academicYearId, academicYear: { schoolId, isActive: true } }, select: { id: true, name: true, displayOrder: true } });
    const { sameGrade, nextGrade } = returningOptions(source, grades);
    if (section.gradeId !== sameGrade?.id && section.gradeId !== nextGrade?.id) throw new BusinessRuleError("Returning students may enroll only in the same grade or the next grade.");
  }
  return { student, section };
}

export async function availableRolls(schoolId: string, studentId: string, sectionId: string, mode: Mode) {
  const { student } = await verifyMove(prisma, schoolId, studentId, sectionId, mode);
  const held = await prisma.student.findMany({ where: { ...scope(schoolId), sectionId, id: { not: studentId }, rollNo: { not: null } }, select: { rollNo: true } });
  const taken = new Set(held.map(row => row.rollNo));
  const currentRollAvailable = student.rollNo === null || !taken.has(student.rollNo);
  const rolls: number[] = [];
  for (let n = 1; rolls.length < 10; n++) if (!taken.has(n)) rolls.push(n);
  if (student.rollNo !== null && currentRollAvailable && !rolls.includes(student.rollNo)) rolls.push(student.rollNo);
  return { currentRoll: student.rollNo, currentRollAvailable, availableRolls: rolls };
}

export async function moveStudent(schoolId: string, actorId: string, input: {studentId: string; newSectionId: string; rollNo?: number; feeStartMonth?: string}, mode: Mode) {
  try {
    return await inSchoolTransaction(schoolId, async tx => {
      // Serialize re-enrollment with fee posting and ensure no two requests claim the same decision.
      if (mode === "returning") await lockBooks(tx, schoolId);
      const { student, section } = await verifyMove(tx, schoolId, input.studentId, input.newSectionId, mode);
      // Keep the destination active and in scope until the transaction commits.
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT s.id FROM sections s JOIN grades g ON g.id = s.grade_id JOIN academic_years y ON y.id = g.academic_year_id WHERE s.id = ${section.id} AND g.id = ${section.gradeId} AND y.id = ${section.grade.academicYearId} AND y.school_id = ${schoolId} AND g.display_order = ${section.grade.displayOrder} AND g.name = ${section.grade.name} AND y.year_bs = ${section.grade.academicYear.yearBS} AND y.is_active = true FOR SHARE OF s, g, y`;
      if (!locked.length) throw new ConflictError("The destination academic year changed. Refresh and try again.");
      const roll = input.rollNo ?? student.rollNo;
      if (mode === "returning" && (roll === null || input.rollNo === undefined || !input.feeStartMonth)) throw new BusinessRuleError("Choose a roll number and fee start month.");
      const updated = await tx.student.updateMany({ where: { id: student.id, ...active,
        sectionId: student.sectionId, rollNo: student.rollNo,
        ...scope(schoolId),
      }, data: { sectionId: section.id, rollNo: roll } });
      if (updated.count !== 1) throw new ConflictError("The student's placement changed. Refresh and try again.");
      if (mode === "returning") {
        const month = nepaliMonths.indexOf(input.feeStartMonth!) + 1;
        if (month < 1) throw new BusinessRuleError("Choose a valid fee start month.");
        await tx.studentFeeStart.create({ data: { studentId: student.id, academicYearId: section.grade.academicYearId, month } });
        const promoted = section.grade.name.trim().toLowerCase() !== student.section.grade.name.trim().toLowerCase();
        // Promotion metadata is the actual enrollment choice, not an alteration of marks/GPA.
        await tx.consolidatedResult.upsert({ where: { studentId_academicYearId: { studentId: student.id, academicYearId: student.section.grade.academicYear.id } },
          create: { studentId: student.id, academicYearId: student.section.grade.academicYear.id, gradeId: student.section.grade.id, promoted, promotedTo: promoted ? section.grade.name : null },
          update: { promoted, promotedTo: promoted ? section.grade.name : null } });
      }
      const updatedStudent = await tx.student.findFirstOrThrow({ where: { id: student.id, ...scope(schoolId) }, include: { section: { include: { grade: true } } } });
      if (mode === "returning") {
        const date = todayInNepalBS();
        await tx.admission.create({ data: { studentId: updatedStudent.id, studentName: updatedStudent.name, studentNameNp: updatedStudent.nameNp, dateOfBirth: updatedStudent.dateOfBirth, gender: updatedStudent.gender,
          fatherName: updatedStudent.fatherName, motherName: updatedStudent.motherName, guardianName: updatedStudent.guardianName, guardianPhone: updatedStudent.guardianPhone, address: updatedStudent.address,
          ...profileFieldsFrom(updatedStudent),
          applyingForGradeId: section.gradeId, academicYearId: section.grade.academicYearId, status: "ENROLLED", appliedDate: date, reviewedDate: date, reviewedById: actorId, remarks: "Returning student — existing record re-enrolled" } });
      }
      await tx.auditLog.create({ data: { userId: actorId, action: mode === "returning" ? "RETURNING_STUDENT_ENROLLED" : "STUDENT_SECTION_TRANSFERRED", entity: "Student", entityId: student.id,
        detail: { sourceSectionId: student.sectionId, destinationSectionId: section.id, previousRoll: student.rollNo, rollNo: roll, sourceYearId: student.section.grade.academicYear.id, academicYearId: section.grade.academicYearId,
          ...(mode === "returning" ? { feeStartMonth: input.feeStartMonth } : {}) }, } });
      return { student: updatedStudent, message: mode === "returning" ? `${student.name} re-enrolled in ${section.grade.name} Section ${section.name}` : `${student.name} transferred from ${student.section.grade.name} Section ${student.section.name} to ${section.grade.name} Section ${section.name}` };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ConflictError("The roll number is taken or this student has already been enrolled. Refresh and choose an available roll number.");
    throw error;
  }
}
