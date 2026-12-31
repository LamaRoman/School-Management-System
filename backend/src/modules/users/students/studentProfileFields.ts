import { z } from "zod";

// Government IDs are supplied externally, may have leading zeroes and are never
// used as the application's identity or assumed unique. All fields are optional.
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional()
  .transform(value => value === "" ? null : value);

export const profileFieldSchemas = {
  fatherPhone: optionalText(30),
  motherPhone: optionalText(30),
  fatherOccupation: optionalText(200),
  motherOccupation: optionalText(200),
  foodAllergy: optionalText(500),
  governmentStudentId: optionalText(100),
  parentEmail: z.string().trim().max(254).refine(value => value === "" || z.string().email().safeParse(value).success, "Enter a valid email address").nullable().optional().transform(value => value === "" ? null : value),
  transportationRequired: z.boolean().nullable().optional(),
  medicalCondition: optionalText(200),
  medicalDetails: optionalText(2_000),
};

export const profileFieldNames = Object.keys(profileFieldSchemas) as (keyof typeof profileFieldSchemas)[];

export function profileFieldSelection(include: boolean) {
  return { fatherPhone: include, motherPhone: include, fatherOccupation: include,
    motherOccupation: include, foodAllergy: include, governmentStudentId: include,
    parentEmail: include, transportationRequired: include, medicalCondition: include, medicalDetails: include };
}

type ProfileFields = Record<Exclude<keyof typeof profileFieldSchemas, "transportationRequired">, string | null> & { transportationRequired: boolean | null };

export function profileFieldsFrom(record: Partial<ProfileFields>): ProfileFields {
  return { fatherPhone: record.fatherPhone ?? null, motherPhone: record.motherPhone ?? null,
    fatherOccupation: record.fatherOccupation ?? null, motherOccupation: record.motherOccupation ?? null,
    foodAllergy: record.foodAllergy ?? null, governmentStudentId: record.governmentStudentId ?? null,
    parentEmail: record.parentEmail ?? null, transportationRequired: record.transportationRequired ?? null,
    medicalCondition: record.medicalCondition ?? null, medicalDetails: record.medicalDetails ?? null };
}

export function withoutProfileFields<T extends object>(record: T): Omit<T, keyof typeof profileFieldSchemas> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !profileFieldNames.includes(key as keyof typeof profileFieldSchemas))) as Omit<T, keyof typeof profileFieldSchemas>;
}
