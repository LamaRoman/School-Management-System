import prisma from "../../utils/prisma";
import { AppError } from "../../errors/errorHandler";

// Used by report JSON and PDF routes to enforce teacher assignments.
export async function verifyStudentAccess(userId: string, role: string, studentId: string): Promise<void> {
  if (role === "ADMIN") return;
  if (role === "TEACHER") {
    const student = await prisma.student.findUnique({ where: { id: studentId }, select: { sectionId: true } });
    if (!student) throw new AppError("Student not found", 404);
    return verifySectionTeacherAccess(userId, student.sectionId);
  }
  throw new AppError("Not authorized to view reports", 403);
}

// S7 — a teacher may view/print reports only for sections they're assigned to
// (any assignment, class teacher or subject teacher), matching
// authorizeStudentRead's assignment check in students/student.service.ts.
// Shared by verifyStudentAccess (single student) and the whole-class batch
// PDF routes in pdf.routes.ts (which check by sectionId directly).
export async function verifySectionTeacherAccess(userId: string, sectionId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { teacherId: true } });
  if (!user?.teacherId) throw new AppError("Teacher record not found", 403);
  const assigned = await prisma.teacherAssignment.findFirst({
    where: { teacherId: user.teacherId, sectionId },
  });
  if (!assigned) throw new AppError("You can only view reports for students in your assigned sections", 403);
}
