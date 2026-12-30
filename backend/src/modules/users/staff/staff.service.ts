import { ConflictError } from "../../../errors/ConflictError";
import { NotFoundError } from "../../../errors/NotFoundError";
import { prepareStaffPassword, resendStaffSetup, sendInitialStaffEmail } from "../../auth/staffEmailActions";
import * as staff from "./staff.repository";
import type { CreateStaff } from "./staff.validation";

export async function list(schoolId: string) {
  return (await staff.list(schoolId)).map(({ staffPasswordSetupPending, ...account }) =>
    staffPasswordSetupPending ? { ...account, staffPasswordSetupPending } : account);
}

export async function create(schoolId: string, { email, password }: CreateStaff) {
  if (await staff.findUserByEmail(email)) throw new ConflictError("A user with this email already exists");

  const account = await staff.create(schoolId, email, await prepareStaffPassword(password));
  const { staffPasswordSetupPending, ...profile } = account;
  const setupEmailSent = await sendInitialStaffEmail(account.id, staffPasswordSetupPending);
  return staffPasswordSetupPending ? { ...profile, staffPasswordSetupPending, setupEmailSent } : profile;
}

async function requireStaff(schoolId: string, id: string) {
  const user = await staff.find(schoolId, id);
  if (!user) throw new NotFoundError("Staff member not found");
  return user;
}

export async function toggle(schoolId: string, id: string) {
  const user = await requireStaff(schoolId, id);
  return staff.setActive(schoolId, id, !user.isActive);
}

export async function resendSetupEmail(schoolId: string, id: string) {
  await requireStaff(schoolId, id);
  await resendStaffSetup(schoolId, id);
}
