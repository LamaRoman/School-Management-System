import { readSchoolSetupProgress } from "./schoolSetup.repository";

export function schoolSetupProgress(schoolId: string) {
  return readSchoolSetupProgress(schoolId);
}
