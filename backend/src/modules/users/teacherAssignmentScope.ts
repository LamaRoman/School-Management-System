import type { Prisma } from "@prisma/client";

export function activeTeacherAssignment(): Prisma.TeacherAssignmentWhereInput {
  return {
    OR: [
      { isTemporary: false },
      { isTemporary: true, expiresAt: null },
      { isTemporary: true, expiresAt: { gt: new Date() } },
    ],
  };
}
