import bcrypt from "bcryptjs";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { ConflictError } from "../../../errors/ConflictError";
import { afterAdminPasswordReset } from "../../auth/passwordReset";
import { prepareStaffPassword, resendStaffSetup, sendInitialStaffEmail } from "../../auth/staffEmailActions";
import { mangleEmail, unmangleEmail } from "../deactivatedEmail";
import * as teachers from "./teacher.repository";
import type { CreateTeacher, ResetTeacherPassword, UpdateTeacher } from "./teacher.validation";

function teacherResponse(teacher: Awaited<ReturnType<typeof teachers.find>>) {
  if (!teacher.user) return { ...teacher, user: null };
  const { staffPasswordSetupPending, ...user } = teacher.user;
  return { ...teacher, user: staffPasswordSetupPending ? { ...user, staffPasswordSetupPending } : user };
}

export async function list(schoolId: string, includeDeactivated = false) {
  return (await teachers.list(schoolId, includeDeactivated)).map(teacherResponse);
}

export async function get(schoolId: string, id: string) {
  return teacherResponse(await teachers.find(schoolId, id));
}

export async function create(schoolId: string, input: CreateTeacher) {
  if (await teachers.findUserByEmail(input.email)) {
    throw new BusinessRuleError("A user with this email already exists");
  }

  // Legacy teachers can hold an email address without a linked login.
  const existingTeacher = await teachers.findActiveByEmail(schoolId, input.email);
  if (existingTeacher) throw new ConflictError(`${existingTeacher.name} is already using this email`);

  const credentials = await prepareStaffPassword(input.password);
  const teacher = await teachers.create(schoolId, {
    name: input.name, nameNp: input.nameNp || null, phone: input.phone || null,
  }, { email: input.email, ...credentials, isActive: true });
  const result = await teachers.find(schoolId, teacher.id);
  const setupEmailSent = result.user && await sendInitialStaffEmail(result.user.id, result.user.staffPasswordSetupPending);
  return credentials.staffPasswordSetupPending
    ? { ...teacherResponse(result), setupEmailSent: !!setupEmailSent }
    : teacherResponse(result);
}

export async function update(schoolId: string, id: string, input: UpdateTeacher) {
  const teacher = await teachers.findWithAccount(schoolId, id);
  if (!teacher.user) {
    // The edit form resends the current email even when it hasn't changed.
    if (input.email && input.email !== teacher.email) {
      throw new ConflictError(
        `${teacher.name} has no login account, so there is no login email to change. Their name, phone and Nepali name can still be edited.`,
      );
    }
    if (input.isActive === true) {
      throw new ConflictError(
        `${teacher.name} has no login account, so reactivating the record will not restore sign-in access.`,
      );
    }
  }

  if (input.email && input.email !== teacher.email) {
    const existingTeacher = await teachers.findActiveByEmail(schoolId, input.email, teacher.id);
    if (existingTeacher) throw new ConflictError(`${existingTeacher.name} is already using this email`);
  }

  const userUpdate: { email?: string; isActive?: boolean; emailVerifiedAt?: null } = {};
  if (input.email && teacher.user) {
    const existingUser = await teachers.findUserByEmail(input.email);
    if (existingUser && existingUser.id !== teacher.user.id) {
      throw new BusinessRuleError("A user with this email already exists");
    }
    userUpdate.email = input.email;
  }

  if (input.isActive !== undefined && teacher.user) {
    userUpdate.isActive = input.isActive;
    if (input.isActive && !input.email) {
      const originalEmail = unmangleEmail(teacher.user.id, teacher.user.email);
      if (originalEmail !== teacher.user.email) {
        const existingUser = await teachers.findUserByEmail(originalEmail);
        if (existingUser && existingUser.id !== teacher.user.id) {
          throw new BusinessRuleError(
            "Cannot restore original email — it is now used by another account. Please set a new email to reactivate.",
          );
        }
        userUpdate.email = originalEmail;
      }
    }
  }

  const emailChanged = !!userUpdate.email && userUpdate.email !== teacher.user?.email;
  if (emailChanged) userUpdate.emailVerifiedAt = null;
  const updated = await teachers.update(schoolId, id, input, teacher.user?.id, userUpdate);
  if (updated.user?.isActive && (emailChanged || userUpdate.isActive === true)) {
    await sendInitialStaffEmail(updated.user.id, updated.user.staffPasswordSetupPending);
  }
  return teacherResponse(updated);
}

export async function resetPassword(schoolId: string, id: string, { newPassword, email }: ResetTeacherPassword) {
  const teacher = await teachers.findWithAccount(schoolId, id);
  if (teacher.user) {
    if (teacher.user.staffPasswordSetupPending) {
      throw new ConflictError("Resend the setup email so this staff member can choose a password.");
    }
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await teachers.updatePassword(teacher.user.id, hashedPassword);
    await afterAdminPasswordReset(teacher.user.id, teacher.user.email);
    return { message: `Password reset for ${teacher.name}` };
  }
  const { loginEmail } = await provisionTeacherLogin(schoolId, teacher, email, newPassword);
  const message = `Login account created for ${teacher.name} (${loginEmail})`;
  return { message: teacher.isActive ? message : `${message} — reactivate them to enable sign-in` };
}

async function provisionTeacherLogin(
  schoolId: string,
  teacher: Awaited<ReturnType<typeof teachers.findWithAccount>>,
  email?: string,
  password?: string,
) {
  const loginEmail = (email || teacher.email)?.trim().toLowerCase();
  if (!loginEmail) {
    throw new BusinessRuleError(
      `${teacher.name} has no login account and no email on record. Provide an email address to create one.`,
    );
  }

  if (await teachers.findUserByEmail(loginEmail)) {
    throw new ConflictError(
      `Cannot create a login for ${teacher.name}: ${loginEmail} is already used by another account. Provide a different email.`,
    );
  }

  const takenByTeacher = await teachers.findActiveByEmail(schoolId, loginEmail, teacher.id);
  if (takenByTeacher) {
    throw new ConflictError(
      `Cannot create a login for ${teacher.name}: ${takenByTeacher.name} is already using ${loginEmail}.`,
    );
  }

  let userId: string;
  try {
    const credentials = await prepareStaffPassword(password);
    userId = await teachers.provisionAccount(schoolId, teacher.id, {
      email: loginEmail, ...credentials, isActive: teacher.isActive,
    }, teacher.email !== loginEmail);
  } catch (error) {
    if (teachers.isUniqueConstraintError(error)) {
      throw new ConflictError(
        `Cannot create a login for ${teacher.name}: ${loginEmail} was just taken by another account.`,
      );
    }
    throw error;
  }
  const setupEmailSent = teacher.isActive && await sendInitialStaffEmail(userId, password === undefined);
  return { loginEmail, setupEmailSent };
}

export async function sendSetupEmail(schoolId: string, id: string, email?: string) {
  const teacher = await teachers.findWithAccount(schoolId, id);
  if (!teacher.user) return provisionTeacherLogin(schoolId, teacher, email);
  await resendStaffSetup(schoolId, teacher.user.id);
  return { setupEmailSent: true };
}

export async function deactivate(schoolId: string, id: string) {
  const teacher = await teachers.findWithAccount(schoolId, id);
  // Release the unique sign-in email for future accounts while retaining the original.
  const linkedUser = teacher.user
    ? { id: teacher.user.id, email: mangleEmail(teacher.user.id, teacher.user.email) }
    : undefined;
  await teachers.deactivate(schoolId, id, linkedUser);
  return { message: `${teacher.name} deactivated` };
}

export async function remove(schoolId: string, id: string, confirm: unknown) {
  if (typeof confirm !== "string" || confirm.trim().toLowerCase() !== "delete permanently") {
    throw new BusinessRuleError('Type "delete permanently" to confirm');
  }
  const teacher = await teachers.findForDeletion(schoolId, id);
  if (teacher.isActive) throw new BusinessRuleError("Deactivate the teacher first, then delete permanently");
  await teachers.remove(schoolId, id, teacher.user?.isActive ? teacher.user.id : undefined);
  return { message: `${teacher.name} permanently deleted` };
}
