import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { inSchoolTransaction } from "../schools/schoolTransaction";
import { assertPostingDate, lockBooks } from "../accounting/accounting.service";
import { buildInvoice } from "../fees/notices/feeNotice.service";
import { nepaliMonths } from "../fees/billing/feeObligations.service";
import { todayInNepalBS } from "../fees/payments/feeReceiptDate.service";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { ConflictError } from "../../errors/ConflictError";
import { NotFoundError } from "../../errors/NotFoundError";
const id = z.string().min(1).max(100);
export const deliverySchema = z.object({
  academicYearId: id, studentId: id.optional(), sectionId: id.optional(),
  month: z.string().refine(m => nepaliMonths.includes(m)), dueDate: z.string().optional(),
  requestKey: z.string().min(12).max(100),
}).strict().refine(v => !!v.studentId !== !!v.sectionId);
type Delivery = z.infer<typeof deliverySchema>;
type Snapshot = {
  student: { name: string; className: string; section: string; rollNo: number | null };
  month: string; yearBS: string; noticeDate: string; dueDate: string | null; amount: number;
  items: { category: string; amount: number; paidMonth?: string; carriedFromMonth?: string }[];
};
export type ParentFeeNotice = { id: string; snapshot: Snapshot; sentAt: Date };
type StaffNotice = ParentFeeNotice & { recipient: string; sender: string };
export async function sendParentFeeNotices(schoolId:string, actorId:string, body:Delivery) {
  const { academicYearId, studentId, sectionId, month, requestKey, dueDate } = body;
  if (dueDate) assertPostingDate(dueDate);
  const fingerprint = createHash("sha256").update(JSON.stringify([actorId,academicYearId,studentId,sectionId,month,dueDate ?? null])).digest("hex");
  return inSchoolTransaction(schoolId, async tx => {
    await lockBooks(tx, schoolId);
    const prior = await tx.$queryRaw<{fingerprint:string; count:number}[]>`SELECT fingerprint, count(*)::int AS count FROM parent_fee_notice_deliveries WHERE school_id=${schoolId} AND request_key=${requestKey} GROUP BY fingerprint`;
    if (prior.length) {
      if (prior.length!==1 || prior[0].fingerprint!==fingerprint) throw new ConflictError("This send request was already used for a different notice.");
      return { sent: prior[0].count, unlinked: 0, settled: 0, replayed: true };
    }
    const actor = await tx.user.findFirst({where:{id:actorId,schoolId,role:"ACCOUNTANT",isActive:true},select:{email:true}});
    if (!actor) throw new NotFoundError("Accountant unavailable.");
    if (!await tx.academicYear.findFirst({where:{id:academicYearId,schoolId},select:{id:true}})) throw new NotFoundError("Academic year unavailable.");
    const scope = { grade: { academicYearId, academicYear:{schoolId} } };
    if (sectionId && !await tx.section.findFirst({where:{id:sectionId,...scope},select:{id:true}})) throw new NotFoundError("Class section unavailable.");
    const students = await tx.student.findMany({where:{id:studentId,sectionId,isActive:true,status:"ACTIVE",section:scope},select:{id:true},take:201});
    if (studentId && !students.length) throw new NotFoundError("Student unavailable in this academic year.");
    if (students.length>200) throw new BusinessRuleError("Send notices to up to 200 students at once.");
    const links = await tx.parentStudent.findMany({where:{studentId:{in:students.map(s=>s.id)},parent:{schoolId,role:"PARENT",parentPortalEnabled:true,isActive:true}},select:{studentId:true,parent:{select:{id:true,email:true}}}});
    let sent=0, unlinked=0, settled=0;
    for (const student of students) {
      const recipients=links.filter(l=>l.studentId===student.id);
      if (!recipients.length) {unlinked++;continue;}
      const invoice=await buildInvoice(student.id,academicYearId,month,tx);
      if (invoice.beforeFeeStart || invoice.grandTotal<=0) {settled++;continue;}
      const snapshot:Snapshot={
        student:{name:invoice.student.name,className:invoice.student.className,section:invoice.student.section,rollNo:invoice.student.rollNo},
        month,yearBS:invoice.yearBS,noticeDate:todayInNepalBS(),dueDate:dueDate||null,amount:invoice.grandTotal,
        items:[...invoice.arrearItems,...invoice.currentItems,...invoice.otherItems].map(({category,amount,paidMonth,carriedFromMonth})=>({category,amount,...(paidMonth?{paidMonth}:{}),...(carriedFromMonth?{carriedFromMonth}:{})})),
      };
      for(const {parent} of recipients) {
        await tx.$executeRaw`INSERT INTO parent_fee_notice_deliveries (id,school_id,academic_year_id,student_id,parent_id,actor_id,recipient,sender,request_key,fingerprint,snapshot)
          VALUES (${randomUUID()},${schoolId},${academicYearId},${student.id},${parent.id},${actorId},${parent.email},${actor.email},${requestKey},${fingerprint},${JSON.stringify(snapshot)}::jsonb)`;
        sent++;
      }
    }
    return {sent,unlinked,settled,replayed:false};
  },{timeout:60000});
}
export async function listSentFeeNotices(schoolId:string,academicYearId:string,before?:string) {
  return inSchoolTransaction(schoolId,async tx=>{
    if (!await tx.academicYear.findFirst({where:{id:academicYearId,schoolId},select:{id:true}})) throw new NotFoundError("Academic year unavailable.");
    const cursor = before ? await tx.$queryRaw<{sentAt:Date;id:string}[]>`SELECT created_at AS "sentAt", id FROM parent_fee_notice_deliveries WHERE school_id=${schoolId} AND academic_year_id=${academicYearId} AND id=${before}` : [];
    if(before&&!cursor.length)throw new NotFoundError("History page unavailable.");
    const older = cursor[0] ? Prisma.sql`AND (created_at,id)<(${cursor[0].sentAt},${cursor[0].id})` : Prisma.empty;
    const rows=await tx.$queryRaw<StaffNotice[]>`SELECT id,recipient,sender,snapshot,created_at AS "sentAt" FROM parent_fee_notice_deliveries WHERE school_id=${schoolId} AND academic_year_id=${academicYearId} ${older} ORDER BY created_at DESC,id DESC LIMIT 51`;
    return {rows:rows.slice(0,50),next:rows.length>50?rows[49].id:null};
  });
}
export async function listChildFeeNotices(schoolId:string,parentId:string,studentId:string) {
  return inSchoolTransaction(schoolId,tx=>tx.$queryRaw<ParentFeeNotice[]>`SELECT d.id,d.snapshot,d.created_at AS "sentAt" FROM parent_fee_notice_deliveries d
    JOIN parent_students ps ON ps.parent_id=d.parent_id AND ps.student_id=d.student_id
    JOIN users p ON p.id=ps.parent_id AND p.school_id=d.school_id AND p.role='PARENT' AND p.parent_portal_enabled AND p.is_active
    WHERE d.school_id=${schoolId} AND d.parent_id=${parentId} AND d.student_id=${studentId}
    ORDER BY d.created_at DESC,d.id DESC LIMIT 50`);
}
