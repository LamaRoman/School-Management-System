import { Prisma } from "@prisma/client";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { ConflictError } from "../../../errors/ConflictError";
import { verifyAcademicYear, verifyGrade, verifySection, verifyStudent } from "../../schools/schoolScope";
import * as promotions from "./promotion.repository";
import type { CopyStructure, PromoteStudents, PromotionQuery, TransferStudent } from "./promotion.validation";

export async function transferRolls(schoolId: string, { studentId, newSectionId }: Omit<TransferStudent, "rollNo">) {
  const [student, , used] = await Promise.all([
    promotions.findStudent(schoolId, studentId),
    promotions.findSection(schoolId, newSectionId),
    promotions.listSectionRolls(schoolId, newSectionId, studentId),
  ]);
  const taken = new Set(used.map(row => row.rollNo));
  const currentRollAvailable = student.rollNo === null || !taken.has(student.rollNo);
  const availableRolls: number[] = [];
  for (let roll = 1; availableRolls.length < 10; roll++) {
    if (!taken.has(roll)) availableRolls.push(roll);
  }
  if (student.rollNo !== null && currentRollAvailable && !availableRolls.includes(student.rollNo)) {
    availableRolls.push(student.rollNo);
  }
  return { currentRoll: student.rollNo, currentRollAvailable, availableRolls };
}

export async function transfer(schoolId: string, { studentId, newSectionId, rollNo }: TransferStudent) {
  await verifyStudent(studentId, schoolId);
  await verifySection(newSectionId, schoolId);
  const student = await promotions.findStudent(schoolId, studentId);
  const newSection = await promotions.findSection(schoolId, newSectionId);
  const targetRoll = rollNo ?? student.rollNo;
  try {
    const updated = await promotions.transferStudent(schoolId, studentId, newSectionId, targetRoll);
    return {
      student: updated,
      message: `${student.name} transferred from ${student.section.grade.name} Section ${student.section.name} to ${newSection.grade.name} Section ${newSection.name}`,
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictError(`Roll number ${targetRoll} is already assigned in ${newSection.grade.name} Section ${newSection.name}. Choose an available roll number.`);
    }
    throw error;
  }
}

export async function copyStructure(schoolId: string, { sourceYearId, targetYearId }: CopyStructure) {
  await verifyAcademicYear(sourceYearId, schoolId);
  await verifyAcademicYear(targetYearId, schoolId);

  return promotions.inTransaction(async tx => {
    // Serialize copies targeting the same year before checking whether it has grades.
    const targetYear = await promotions.lockTargetYear(tx, schoolId, targetYearId);
    if (await promotions.countGrades(tx, targetYearId) > 0) {
      throw new BusinessRuleError("Target year already has grades. Cannot copy structure to a year that already has data.");
    }

    const { grades, examTypes, policies } = await promotions.readStructure(tx, sourceYearId);
    const gradeIds = new Map<string, string>();
    const examTypeIds = new Map<string, string>();
    for (const grade of grades) {
      const newGrade = await promotions.createGrade(tx, {
        name: grade.name,
        displayOrder: grade.displayOrder,
        academicYearId: targetYearId,
        sections: { create: grade.sections.length > 0 ? grade.sections.map(({ name }) => ({ name })) : [{ name: "A" }] },
        subjects: {
          create: grade.subjects.map(subject => ({
            name: subject.name,
            nameNp: subject.nameNp,
            fullTheoryMarks: subject.fullTheoryMarks,
            fullPracticalMarks: subject.fullPracticalMarks,
            creditHour: subject.creditHour,
            isOptional: subject.isOptional,
            displayOrder: subject.displayOrder,
          })),
        },
        observationCategories: {
          create: grade.observationCategories.map(({ name, nameNp, displayOrder }) => ({
            name, nameNp, displayOrder, isActive: true,
          })),
        },
      });
      gradeIds.set(grade.id, newGrade.id);
    }

    for (const examType of examTypes) {
      const created = await promotions.createExamType(tx, {
        name: examType.name,
        isFinal: examType.isFinal,
        displayOrder: examType.displayOrder,
        academicYearId: targetYearId,
        paperSize: examType.paperSize,
      });
      examTypeIds.set(examType.id, created.id);
    }

    for (const policy of policies) {
      const gradeId = gradeIds.get(policy.gradeId);
      const examTypeId = examTypeIds.get(policy.examTypeId);
      if (gradeId && examTypeId) {
        await promotions.createPolicy(tx, { gradeId, examTypeId, weightagePercent: policy.weightagePercent });
      }
    }

    return {
      message: `Copied ${grades.length} grades, ${examTypes.length} exam types, and grading policies to ${targetYear.yearBS} B.S.`,
      gradesCreated: grades.length,
      examTypesCreated: examTypes.length,
    };
  });
}

export async function listStudents(schoolId: string, { sourceYearId, gradeId }: PromotionQuery) {
  await verifyGrade(gradeId, schoolId);
  const grade = await promotions.findGrade(schoolId, gradeId);
  const students = await promotions.listActiveStudents(schoolId, gradeId);
  const results = await promotions.listResults(sourceYearId, students.map(student => student.id));
  const resultMap = new Map(results.map(result => [result.studentId, result]));

  return {
    grade: { id: grade.id, name: grade.name },
    students: students.map(student => ({
      id: student.id,
      name: student.name,
      nameNp: student.nameNp,
      rollNo: student.rollNo,
      sectionName: student.section.name,
      sectionId: student.sectionId,
      promoted: resultMap.get(student.id)?.promoted || false,
      totalPercentage: resultMap.get(student.id)?.totalPercentage || null,
      remarks: resultMap.get(student.id)?.remarks || null,
      status: student.status,
    })),
  };
}

export async function promote(
  schoolId: string, { sourceYearId, targetYearId, sourceGradeId, promotions: requests }: PromoteStudents,
) {
  const [sourceYear, targetYear] = await Promise.all([verifyAcademicYear(sourceYearId, schoolId), verifyAcademicYear(targetYearId, schoolId)]);
  await verifyGrade(sourceGradeId, schoolId);

  const sourceGrade = await promotions.findGrade(schoolId, sourceGradeId);
  if (Number(targetYear.yearBS) <= Number(sourceYear.yearBS) || sourceGrade.academicYearId !== sourceYearId) throw new BusinessRuleError("Promotion must use the student’s source academic year and a later target year");
  const targetGrades = await promotions.listTargetGrades(schoolId, targetYearId);
  const nextGrade = targetGrades.find(grade => grade.displayOrder === sourceGrade.displayOrder + 1);
  const sameGrade = targetGrades.find(grade => grade.displayOrder === sourceGrade.displayOrder);

  const uniqueStudentIds = [...new Set(requests.map(request => request.studentId))];
  if (uniqueStudentIds.length !== requests.length) throw new BusinessRuleError("A student may appear only once in a promotion batch");
  const validStudentCount = await promotions.countSourceStudents(schoolId, sourceGradeId, uniqueStudentIds);
  if (validStudentCount !== uniqueStudentIds.length) {
    throw new BusinessRuleError("One or more students do not belong to the source grade");
  }

  const planned: promotions.StudentChange[] = [];
  let promoted = 0;
  let retained = 0;
  let graduated = 0;

  for (const { action, studentId, targetSectionId } of requests) {
    if (action === "GRADUATE") {
      planned.push({ studentId, data: { status: "GRADUATED", isActive: false } });
      graduated++;
      continue;
    }

    const retaining = action === "RETAIN";
    const targetGrade = retaining ? sameGrade : nextGrade;
    if (!targetGrade) {
      throw new BusinessRuleError(retaining
        ? `Grade ${sourceGrade.name} not found in target year`
        : `No next grade found after ${sourceGrade.name} in target year`);
    }
    const targetSection = targetSectionId
      ? targetGrade.sections.find(section => section.id === targetSectionId)
      : targetGrade.sections[0];
    if (!targetSection) {
      throw new BusinessRuleError(retaining
        ? "No section found in target year for retention"
        : "No section found in target year for promotion");
    }

    planned.push({ studentId, data: { sectionId: targetSection.id, status: "ACTIVE", rollNo: null }, ...(!retaining ? { promotionDestination: targetGrade.name } : {}) });
    if (retaining) retained++;
    else promoted++;
  }

  await promotions.applyChanges(schoolId, sourceYearId, sourceGradeId, planned);
  return { message: `Promotion complete: ${promoted} promoted, ${retained} retained, ${graduated} graduated`, promoted, retained, graduated };
}
