import { BusinessRuleError } from "../../errors/BusinessRuleError";

export function dashboardQuery({ academicYearId, todayBS }: Record<string, unknown>) {
  return {
    academicYearId: academicYearId ? String(academicYearId) : undefined,
    todayBS: typeof todayBS === "string" ? todayBS : "",
  };
}

export function absentStudentsQuery({ date, academicYearId }: Record<string, unknown>) {
  if (!date) throw new BusinessRuleError("date is required");

  return {
    date: String(date),
    academicYearId: academicYearId ? String(academicYearId) : undefined,
  };
}
