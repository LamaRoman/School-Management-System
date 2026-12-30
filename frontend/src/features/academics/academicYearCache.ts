// Keep this key identical for all academic-year readers. Updates use the
// authoritative year list already fetched by the writer; no extra API call.
export const ACTIVE_YEAR_KEY = "/academic-years/active";

type Year = { id: string; yearBS: string; isActive: boolean };
export async function syncActiveYearCache<T extends Year>(
  years: T[],
  mutate: (key: string, data: T | null, options: { revalidate: false }) => Promise<unknown>,
) {
  await mutate(ACTIVE_YEAR_KEY, years.find(year => year.isActive) ?? null, { revalidate: false });
}
