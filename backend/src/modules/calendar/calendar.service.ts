import { revalidateWebsite } from "../communications/website/websiteRevalidate.service";
import { expandRange, normalizeRange } from "./bsRange.service";
import * as events from "./calendar.repository";
import { DEFAULT_WEEKLY_OFF_DAYS } from "./schoolDay.service";
import type { CreateCalendarEvent, EventQuery, UpdateCalendarEvent } from "./calendar.validation";

async function loadMergedEvents(schoolId: string, { year, from }: Pick<EventQuery, "year" | "from">) {
  // Include multi-day entries whose end overlaps the requested window.
  const date = year ? { startsWith: `${year}/` } : from ? { gte: from } : undefined;
  const [schoolEvents, masterEvents] = await Promise.all([
    events.listEvents(schoolId, date),
    events.listMasterEvents(date),
  ]);

  return [
    ...masterEvents.map((e) => ({
      id: e.id,
      title: e.title,
      description: e.description,
      date: e.date,
      endDate: null as string | null,
      type: e.type,
      isMaster: true as const,
      source: e.source,
    })),
    ...schoolEvents.map((e) => ({
      id: e.id,
      title: e.title,
      description: e.description,
      date: e.date,
      endDate: e.endDate,
      type: e.type,
      isMaster: false as const,
      createdBy: e.createdBy,
    })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export async function list(schoolId: string, query: EventQuery) {
  const merged = await loadMergedEvents(schoolId, query);
  return query.limit === undefined ? merged : merged.slice(0, query.limit);
}

export async function view(schoolId: string, year: string) {
  const [merged, weeklyOffDays] = await Promise.all([
    loadMergedEvents(schoolId, { year }),
    events.findWeeklyOffDays(schoolId),
  ]);
  return {
    weeklyOffDays: weeklyOffDays?.length ? weeklyOffDays : DEFAULT_WEEKLY_OFF_DAYS,
    events: merged.map(({ id, title, description, date, endDate, type, isMaster }) => ({
      id, title, description, date, endDate, type, isMaster,
    })),
  };
}

export async function create(schoolId: string, userId: string, input: CreateCalendarEvent) {
  const event = await events.createEvent({
    title: input.title,
    description: input.description || null,
    date: input.date,
    endDate: normalizeRange(input.date, input.endDate),
    type: input.type,
    school: { connect: { id: schoolId } },
    createdBy: { connect: { id: userId } },
  });
  revalidateWebsite(schoolId, "calendar");
  return event;
}

export function requireEvent(schoolId: string, id: string) {
  return events.findEvent(schoolId, id);
}

export async function update(schoolId: string, id: string, { endDate, ...rest }: UpdateCalendarEvent) {
  const existing = await events.findEvent(schoolId, id);
  const effectiveStart = rest.date ?? existing.date;
  const effectiveEnd = endDate !== undefined ? endDate : existing.endDate;
  const updated = await events.updateEvent(schoolId, id, {
    ...rest,
    endDate: endDate !== undefined || rest.date !== undefined ? normalizeRange(effectiveStart, effectiveEnd) : undefined,
  });
  revalidateWebsite(schoolId, "calendar");
  return updated;
}

export async function remove(schoolId: string, id: string) {
  await events.deleteEvent(schoolId, id);
  revalidateWebsite(schoolId, "calendar");
}

export async function listPublic(identifier: string) {
  const school = await events.findPublicSchool(identifier);
  if (!school) return [];
  const [schoolEvents, masterEvents] = await events.findPublicEvents(school.id);

  // The public website expects ONE date per entry, so a multi-day entry (a vacation) is
  // handed out as one entry per day — the feed's shape is exactly what it always was and
  // no website needs to change. The first day keeps the entry's id; later days are suffixed
  // so ids stay unique.
  const schoolDays = schoolEvents.flatMap(({ endDate, ...e }) =>
    endDate
      ? expandRange(e.date, endDate).map((day, i) => ({ ...e, id: i === 0 ? e.id : `${e.id}:${day}`, date: day }))
      : [e],
  );

  const merged = [
    ...schoolDays.map((e) => ({ ...e, isMaster: false as const })),
    ...masterEvents.map((e) => ({ ...e, isMaster: true as const })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return merged;
}
