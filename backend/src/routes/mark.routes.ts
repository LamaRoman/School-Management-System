import { Router } from "express";
import { z } from "zod";
import prisma from "../utils/prisma";
import { authenticate, authorize, getSchoolId } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { verifySection, verifySubject, verifyExamType, verifyAcademicYear, verifyStudent } from "../utils/schoolScope";
import { activeTeacherAssignment } from "../utils/teacherAssignmentScope";

const router = Router();

// GET /api/marks?sectionId=xxx&subjectId=xxx&examTypeId=xxx
router.get("/", authenticate, authorize("ADMIN", "TEACHER"), async (req, res) => {
  const schoolId = getSchoolId(req);
  const { sectionId, subjectId, examTypeId, studentId } = req.query;
  if (sectionId) await verifySection(String(sectionId), schoolId);
  if (examTypeId) await verifyExamType(String(examTypeId), schoolId);
  if (studentId) await verifyStudent(String(studentId), schoolId);
  // Mandatory school scoping — always filter marks to this school
  const where: any = {
    student: { section: { grade: { academicYear: { schoolId } } } },
  };
  if (studentId) where.studentId = String(studentId);
  if (subjectId) where.subjectId = String(subjectId);
  if (examTypeId) where.examTypeId = String(examTypeId);
  if (sectionId) where.student = { ...where.student, sectionId: String(sectionId) };

  const marks = await prisma.mark.findMany({
    where,
    include: {
      student: { select: { id: true, name: true, rollNo: true } },
      subject: { select: { id: true, name: true, fullTheoryMarks: true, fullPracticalMarks: true } },
      examType: { select: { id: true, name: true } },
    },
    orderBy: { student: { rollNo: "asc" } },
  });
  res.json({ data: marks });
});

// POST /api/marks/bulk — teacher enters marks for entire class + subject + exam
router.post("/bulk", authenticate, authorize("ADMIN", "TEACHER"), async (req, res) => {
  const schema = z.object({
    subjectId: z.string().min(1),
    examTypeId: z.string().min(1),
    academicYearId: z.string().min(1),
    marks: z.array(
      z.object({
        studentId: z.string().min(1),
        theoryMarks: z.number().min(0).nullable().optional(),
        practicalMarks: z.number().min(0).nullable().optional(),
        isAbsent: z.boolean().default(false),
      })
    ).min(1).max(500),
  });

  const { subjectId, examTypeId, academicYearId, marks } = schema.parse(req.body);
  const schoolId = getSchoolId(req);
  await verifySubject(subjectId, schoolId);
  await verifyExamType(examTypeId, schoolId);
  await verifyAcademicYear(academicYearId, schoolId);

  // Validate marks don't exceed full marks
  const subject = await prisma.subject.findUniqueOrThrow({ where: { id: subjectId } });

  // Verify every studentId actually belongs to this subject's grade in this
  // school. Without this, a teacher/admin could upsert marks for arbitrary
  // student ids — including students in another section or another school.
  const uniqueStudentIds = [...new Set(marks.map((m) => m.studentId))];
  const students = await prisma.student.findMany({
    where: {
      id: { in: uniqueStudentIds },
      section: { grade: { id: subject.gradeId, academicYear: { schoolId } } },
    },
    select: { sectionId: true },
  });
  if (students.length !== uniqueStudentIds.length) {
    throw new AppError("One or more students do not belong to this subject's class", 400);
  }

  // For an OPTIONAL subject, belonging to the grade is not enough — the student has to
  // actually take it. A mark saved against a student who is not enrolled would be
  // ignored by every results calculation (R7a), so it would sit in the database looking
  // entered while never appearing on the report card. Reject it instead.
  if (subject.isOptional) {
    const enrolledCount = await prisma.studentOptionalSubject.count({
      where: { subjectId, studentId: { in: uniqueStudentIds } },
    });
    if (enrolledCount !== uniqueStudentIds.length) {
      throw new AppError(
        "One or more students are not enrolled in this optional subject. Assign it to them first.",
        400
      );
    }
  }

  for (const m of marks) {
    if (m.theoryMarks != null && m.theoryMarks > subject.fullTheoryMarks) {
      throw new AppError(`Theory marks (${m.theoryMarks}) exceed full marks (${subject.fullTheoryMarks}) for student ${m.studentId}`);
    }
    if (m.practicalMarks != null && m.practicalMarks > subject.fullPracticalMarks) {
      throw new AppError(`Practical marks (${m.practicalMarks}) exceed full marks (${subject.fullPracticalMarks}) for student ${m.studentId}`);
    }
  }

  const results = await prisma.$transaction(async tx => {
    if (req.user!.role === "TEACHER") {
      const user = await tx.user.findUnique({ where: { id: req.user!.userId }, select: { teacherId: true } });
      if (!user?.teacherId) throw new AppError("Teacher record not found", 403);
      const sectionIds = [...new Set(students.map(student => student.sectionId))];
      const assignments = await tx.teacherAssignment.findMany({
        where: {
          teacherId: user.teacherId, subjectId, sectionId: { in: sectionIds }, isClassTeacher: false,
          ...activeTeacherAssignment(),
        },
        select: { sectionId: true },
      });
      if (assignments.length !== sectionIds.length) {
        throw new AppError("An active subject assignment is required for each section to save marks", 403);
      }
    }

    const saved = [];
    for (const m of marks) {
      saved.push(await tx.mark.upsert({
        where: {
          studentId_subjectId_examTypeId_academicYearId: {
            studentId: m.studentId,
            subjectId,
            examTypeId,
            academicYearId,
          },
        },
        update: {
          theoryMarks: m.isAbsent ? null : m.theoryMarks,
          practicalMarks: m.isAbsent ? null : m.practicalMarks,
          isAbsent: m.isAbsent,
        },
        create: {
          studentId: m.studentId,
          subjectId,
          examTypeId,
          academicYearId,
          theoryMarks: m.isAbsent ? null : m.theoryMarks,
          practicalMarks: m.isAbsent ? null : (m.practicalMarks ?? (subject.fullPracticalMarks > 0 ? null : 0)),
          isAbsent: m.isAbsent,
        },
      }));
    }
    return saved;
  }, { timeout: 15000 });

  res.json({ data: results });
});

export default router;
