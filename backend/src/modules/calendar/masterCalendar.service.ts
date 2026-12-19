import { NotFoundError } from "../../errors/NotFoundError";
import * as events from "./calendar.repository";
import { fetchNepalHolidaysForBSYear } from "./calendarific.service";
import type { CreateMasterEvent, UpdateMasterEvent } from "./calendar.validation";

export function list(year?: string) {
  return events.listMasterEvents(year ? { startsWith: `${year}/` } : undefined);
}

export function create(userId: string, data: CreateMasterEvent) {
  return events.createMasterEvent({
    title: data.title,
    description: data.description || null,
    date: data.date,
    type: data.type,
    source: "MANUAL",
    createdBy: { connect: { id: userId } },
  });
}

export function requireEvent(id: string) {
  return events.findMasterEvent(id);
}

export function update(id: string, data: UpdateMasterEvent) {
  return events.updateMasterEvent(id, { ...data, description: data.description === "" ? null : data.description });
}

export async function remove(id: string) {
  await events.deleteMasterEvent(id);
}

export async function importHolidays(userId: string, year: number) {
  const fetched = await fetchNepalHolidaysForBSYear(year);
  if (fetched.length === 0) throw new NotFoundError(`No Nepal holidays found for BS ${year}`);

  const existing = await events.findImportedEvents(fetched.map(holiday => holiday.externalId));
  const existingIds = new Set(existing.map(event => event.externalId));
  const pending = fetched.filter(holiday => !existingIds.has(holiday.externalId));

  if (pending.length > 0) {
    await events.importEvents(pending.map(holiday => ({
      title: holiday.title, description: holiday.description ?? null, date: holiday.bsDate,
      type: "HOLIDAY", source: "CALENDARIFIC", externalId: holiday.externalId, createdById: userId,
    })));
  }
  return { year, fetched: fetched.length, imported: pending.length, skipped: fetched.length - pending.length };
}
