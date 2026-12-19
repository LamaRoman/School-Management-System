import { NotFoundError } from "../../../errors/NotFoundError";
import type { z } from "zod";
import * as validation from "./reportCardSettings.validation";
import * as repository from "./reportCardSettings.repository";

export async function get(schoolId: string) {
  const school = await repository.findSchool(schoolId);
  if (!school) {
    return null;
  }

  let settings = await repository.findSettings(school.id);

  // Auto-create default settings if none exist
  if (!settings) {
    settings = await repository.createDefaults(school.id);
  }

  return settings;
}

export async function update(schoolId: string, body: z.infer<typeof validation.updateSchema>) {
  const data = body;

  const school = await repository.findSchool(schoolId);
  if (!school) {
    throw new NotFoundError("School not found");
  }

  const settings = await repository.upsertSettings(school.id, data);

  return settings;
}
