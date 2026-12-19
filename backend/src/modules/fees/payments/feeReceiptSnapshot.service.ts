import { Prisma } from "@prisma/client";
import { z } from "zod";

export const receiptSchoolSelect = { name: true, nameNp: true, address: true, phone: true } satisfies Prisma.SchoolSelect;
export const receiptStudentSelect = {
  name: true, rollNo: true,
  section: { select: { name: true, grade: { select: { id: true, name: true } } } },
} satisfies Prisma.StudentSelect;

type StudentSource = Prisma.StudentGetPayload<{ select: typeof receiptStudentSelect }>;
const studentSnapshot = z.object({
  name: z.string(), className: z.string(), section: z.string(), rollNo: z.number().nullable(),
});

export function snapshotReceiptStudent(student: StudentSource) {
  return {
    name: student.name, className: student.section.grade.name, section: student.section.name, rollNo: student.rollNo,
  };
}

export function receiptStudentDetails(payment: { receiptStudent: Prisma.JsonValue; student: StudentSource }) {
  const snapshot = studentSnapshot.safeParse(payment.receiptStudent);
  return snapshot.success ? snapshot.data : snapshotReceiptStudent(payment.student);
}


export const feeReceiptPartiesSelect = {
  receiptStudent: true,
  receivedFrom: true,
  student: { select: receiptStudentSelect },
} satisfies Prisma.FeePaymentSelect;

export function feeReceiptParties(payment: Prisma.FeePaymentGetPayload<{ select: typeof feeReceiptPartiesSelect }>) {
  return { studentName: receiptStudentDetails(payment).name, receivedFrom: payment.receivedFrom };
}
