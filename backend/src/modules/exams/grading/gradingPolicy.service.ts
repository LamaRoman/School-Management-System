import { verifyGrade,verifyExamTypesInYear } from "../../schools/schoolScope";
import { GRADING_SCALE } from "./grading.service";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import type { z } from "zod";
import * as validation from "./gradingPolicy.validation";
import * as repository from "./gradingPolicy.repository";
import type * as queries from "../examQueries.validation";

export async function scale() {
  return GRADING_SCALE;
}

export async function list(schoolId: string, query: ReturnType<typeof queries.gradingPolicyQuery>) {
  const { gradeId } = query;
  if (gradeId !== undefined) await verifyGrade(gradeId, schoolId);
  return repository.listInSchool(schoolId, gradeId);
}

export async function save(schoolId: string, body: z.infer<typeof validation.saveSchema>) {
  const { gradeId, policies } = body;

  const grade = await verifyGrade(gradeId, schoolId);

  // S4a — a correctness bug rather than a security one. These weightages are
  // what turn term marks into the annual result, so a policy pointing at an
  // exam type from a *different* academic year produces a silently wrong
  // weighted final result with nothing to flag it.
  await verifyExamTypesInYear(policies.map((p) => p.examTypeId), grade.academicYearId);

  // Validate total = 100
  const total = policies.reduce((sum, p) => sum + p.weightagePercent, 0);
  if (Math.abs(total - 100) > 0.01) {
    throw new BusinessRuleError(`Weightages must total 100%. Current total: ${total}%`);
  }

  // Upsert each policy
  const results = await repository.upsertPolicies(gradeId, policies);

  return results;
}
