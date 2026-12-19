import { Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";
import { publicSchoolFilter } from "../communications/website/publicOrigins.service";

const author = { createdBy: { select: { id: true, email: true } } } as const;
const publicTypes = ["EVENT", "HOLIDAY"] as const;

export function listEvents(schoolId: string, date?: Prisma.StringFilter) {
  const where: Prisma.CalendarEventWhereInput = { schoolId };
  if (date) where.OR = [{ date }, { endDate: date }];
  return prisma.calendarEvent.findMany({ where, include: author, orderBy: { date: "asc" } });
}

export function listMasterEvents(date?: Prisma.StringFilter) {
  return prisma.masterCalendarEvent.findMany({ where: { date }, orderBy: { date: "asc" } });
}

export async function findWeeklyOffDays(schoolId: string) {
  return (await prisma.school.findUnique({ where: { id: schoolId }, select: { weeklyOffDays: true } }))?.weeklyOffDays;
}

export function findEvent(schoolId: string, id: string) {
  return prisma.calendarEvent.findUniqueOrThrow({ where: { id, schoolId }, select: { date: true, endDate: true } });
}

export function createEvent(data: Prisma.CalendarEventCreateInput) {
  return prisma.calendarEvent.create({ data, include: author });
}

export function updateEvent(schoolId: string, id: string, data: Prisma.CalendarEventUpdateInput) {
  return prisma.calendarEvent.update({ where: { id, schoolId }, data, include: author });
}

export function deleteEvent(schoolId: string, id: string) {
  return prisma.calendarEvent.delete({ where: { id, schoolId } });
}

export function findMasterEvent(id: string) {
  return prisma.masterCalendarEvent.findUniqueOrThrow({ where: { id }, select: { id: true } });
}

export function createMasterEvent(data: Prisma.MasterCalendarEventCreateInput) {
  return prisma.masterCalendarEvent.create({ data });
}

export function updateMasterEvent(id: string, data: Prisma.MasterCalendarEventUpdateInput) {
  return prisma.masterCalendarEvent.update({ where: { id }, data });
}

export function deleteMasterEvent(id: string) {
  return prisma.masterCalendarEvent.delete({ where: { id } });
}

export function findImportedEvents(externalIds: string[]) {
  return prisma.masterCalendarEvent.findMany({ where: { externalId: { in: externalIds } }, select: { externalId: true } });
}

export function importEvents(data: Prisma.MasterCalendarEventCreateManyInput[]) {
  return prisma.masterCalendarEvent.createMany({ data });
}

export function findPublicSchool(identifier: string) {
  return prisma.school.findFirst({
    where: { OR: [{ id: identifier }, { code: identifier.toUpperCase() }], ...publicSchoolFilter },
    select: { id: true },
  });
}

export function findPublicEvents(schoolId: string) {
  return Promise.all([
    prisma.calendarEvent.findMany({
      where: { schoolId, type: { in: [...publicTypes] } },
      select: { id: true, title: true, description: true, date: true, endDate: true, type: true },
      orderBy: { date: "asc" },
    }),
    prisma.masterCalendarEvent.findMany({
      where: { type: { in: [...publicTypes] } },
      select: { id: true, title: true, description: true, date: true, type: true },
      orderBy: { date: "asc" },
    }),
  ]);
}

export function findDayInputs(schoolId: string, date: string) {
  // One round trip, not three: the admin dashboard calls this on every load (including
  // cache hits) and a test pins that path's query count.
  return prisma.$queryRaw<
    { weekly_off_days: number[] | null; school_holidays: string[] | null; national_holidays: string[] | null }[]
  >(Prisma.sql`
    SELECT
      (SELECT s.weekly_off_days FROM schools s WHERE s.id = ${schoolId}) AS weekly_off_days,
      (SELECT array_agg(e.title ORDER BY e.title) FROM calendar_events e
         WHERE e.school_id = ${schoolId} AND e.type = 'HOLIDAY'
           AND e.date <= ${date} AND COALESCE(e.end_date, e.date) >= ${date}) AS school_holidays,
      (SELECT array_agg(m.title ORDER BY m.title) FROM master_calendar_events m
         WHERE m.date = ${date} AND m.type = 'HOLIDAY') AS national_holidays
  `);
}
