import { BusinessRuleError } from "../../../errors/BusinessRuleError";

type Query = Record<string, unknown>;

function optionalText(value: unknown): string | undefined {
  return value ? String(value) : undefined;
}

export function dailyCashbookQuery(query: Query) {
  if (!query.date || (!query.academicYearId && query.allYears !== "true")) {
    throw new BusinessRuleError("date and academicYearId are required");
  }
  return { date: String(query.date), academicYearId: optionalText(query.academicYearId) };
}

export function paymentHistoryQuery(query: Query) {
  const dashboard = query.dashboard === "true";
  if (!query.academicYearId && !dashboard) throw new BusinessRuleError("academicYearId is required");

  return {
    academicYearId: optionalText(query.academicYearId),
    search: optionalText(query.search),
    dateFrom: optionalText(query.dateFrom),
    dateTo: optionalText(query.dateTo),
    gradeId: optionalText(query.gradeId),
    sectionId: optionalText(query.sectionId),
    pageNum: Math.max(1, parseInt(String(query.page), 10) || 1),
    pageSize: Math.min(100, Math.max(1, parseInt(String(query.limit), 10) || 50)),
    dashboard,
    paymentDate: typeof query.paymentDate === "string" ? query.paymentDate : undefined,
  };
}

export function academicYearQuery(query: Query) {
  const { academicYearId } = query;
  if (!academicYearId) throw new BusinessRuleError("academicYearId is required");
  return { academicYearId: String(academicYearId) };
}

export function defaultersQuery(query: Query) {
  return {
    academicYearId: academicYearQuery(query).academicYearId,
    gradeId: optionalText(query.gradeId),
    sectionId: optionalText(query.sectionId),
    monthName: String(query.currentMonth === undefined ? "Magh" : query.currentMonth),
    summaryOnly: query.summaryOnly === "true",
  };
}

export function monthlySummaryQuery(query: Query) {
  return {
    academicYearId: academicYearQuery(query).academicYearId,
    month: optionalText(query.month),
  };
}
