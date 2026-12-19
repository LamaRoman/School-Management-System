import prisma from "../../utils/prisma";
import type { z } from "zod";
import type * as validation from "./gradingPolicy.validation";

export function list(gradeId: unknown) {
  return prisma.gradingPolicy.findMany({
    where: gradeId ? { gradeId: String(gradeId) } : undefined,
    include: {
      examType: { select: { name: true, displayOrder: true } },
      grade: { select: { name: true } },
    },
    orderBy: { examType: { displayOrder: "asc" } },
  });
}

export function upsertPolicies(gradeId: string, policies: z.infer<typeof validation.saveSchema>["policies"]) {
  return prisma.$transaction(
    policies.map((p) =>
      prisma.gradingPolicy.upsert({
        where: { examTypeId_gradeId: { examTypeId: p.examTypeId, gradeId } },
        update: { weightagePercent: p.weightagePercent },
        create: { examTypeId: p.examTypeId, gradeId, weightagePercent: p.weightagePercent },
      })
    )
  );
}
