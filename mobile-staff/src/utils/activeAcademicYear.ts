export interface ActiveAcademicYear { id: string; yearBS: string; isActive: boolean }

/** Operational accounting must not silently select a historical year. */
export function selectActiveAcademicYear(years: unknown): ActiveAcademicYear | null {
  if (!Array.isArray(years)) return null;
  return years.find((year): year is ActiveAcademicYear =>
    typeof year?.id === 'string' && typeof year?.yearBS === 'string' && year.isActive === true,
  ) ?? null;
}

export function activeGradeQuery(year: ActiveAcademicYear | null): { academicYearId: string } | null {
  return year?.isActive ? { academicYearId: year.id } : null;
}
