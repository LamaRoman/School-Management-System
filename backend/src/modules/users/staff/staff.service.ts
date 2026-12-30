import bcrypt from "bcryptjs";
import { ConflictError } from "../../../errors/ConflictError";
import { NotFoundError } from "../../../errors/NotFoundError";
import { afterAdminPasswordReset } from "../../auth/passwordReset";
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

export async function resetPassword(schoolId: string, id: string, password: string) {
  const user = await requireStaff(schoolId, id);
  if (user.staffPasswordSetupPending) throw new ConflictError("Resend the setup email so this staff member can choose a password.");
  const passwordHash = await bcrypt.hash(password, 10);
  await staff.updatePassword(schoolId, id, passwordHash);
  await afterAdminPasswordReset(user.id, user.email);
}

export async function resendSetupEmail(schoolId: string, id: string) {
  await requireStaff(schoolId, id);
  await resendStaffSetup(schoolId, id);
}
