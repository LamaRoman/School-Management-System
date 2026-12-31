import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { inSchoolTransaction } from "../../schools/schoolTransaction";
import { lockBooks, assertPostingDate } from "../../accounting/accounting.service";
import { todayInNepalBS, feeReceiptTiming } from "../payments/feeReceiptDate.service";
import { receiptSchoolSelect, receiptStudentSelect, receiptStudentDetails, snapshotReceiptStudent } from "../payments/feeReceiptSnapshot.service";
import { buildInvoice } from "../notices/feeNotice.service";
import { nepaliMonths, feeMinorUnits, feeRupees } from "../billing/feeObligations.service";
import { NotFoundError } from "../../../errors/NotFoundError";
import { ForbiddenError } from "../../../errors/ForbiddenError";
import { ConflictError } from "../../../errors/ConflictError";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import type { AuthPayload } from "../../auth/auth";
import { getEntitlements } from "../../subscriptions/subscription.policy";
import { feeDocumentBrand, renderFeeDocumentEmail, type FeeDocument } from "./feeDocumentEmail.template";
import { whatsappContacts } from "./feeWhatsAppContact";
import { emailConfigured, deliverFeeDocument } from "./feeDocumentEmail.transport";

const id = z.string().min(1).max(140);
const targetSchema = z.discriminatedUnion("kind", [
  z.object({kind:z.literal("RECEIPT"),receiptNumber:id}).strict(),
  z.object({kind:z.literal("NOTICE"),studentId:id,academicYearId:id,month:z.string().refine(m=>nepaliMonths.includes(m)),dueDate:z.string().max(10).optional()}).strict(),
]);
export const sendDocumentSchema = z.object({target:targetSchema, guardianId:id, recipient:z.string().email().max(254), confirmRecordedContact:z.boolean().optional(), fingerprint:z.string().regex(/^[a-f0-9]{64}$/),requestKey:z.string().uuid()}).strict();
export type Target = z.infer<typeof targetSchema>;
type Send = z.infer<typeof sendDocumentSchema>;
const hash = (value:unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const docKey = (target:Target) => hash(target.kind === "RECEIPT" ? [target.kind,target.receiptNumber] : [target.kind,target.studentId,target.academicYearId,target.month]);
const auditEntity = "FeeDocumentEmail";
type HistoryDetail = {status:string;recipient:string;actor:string;title:string;reference:string;student:string;className:string;period?:string;amount:number;fingerprint:string;guardianId:string;completedAt?:string;document?:FeeDocument};
const detailOf = (detail: Prisma.JsonValue) => detail as unknown as HistoryDetail;
export const parseEmailTarget = (query: unknown) => targetSchema.parse(query);
const canSend = (actor:AuthPayload) => actor.role === "ACCOUNTANT" && !!actor.subscriptionAccess && !actor.subscriptionAccess.readOnly && actor.subscriptionAccess.features.includes("PARENT_PORTAL") && actor.subscriptionAccess.features.includes("ACCOUNTANT");
const activeStudent = (schoolId:string) => ({isActive:true,status:"ACTIVE" as const,section:{grade:{academicYear:{schoolId}}}});
const schoolProfile = z.object({name:z.string(),address:z.string().nullable().optional(),phone:z.string().nullable().optional()});
const day = 86400000;
function configuredLimit(key:string,fallback:number,ceiling:number) {
  const raw = process.env[key];
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? Math.min(value,ceiling) : fallback;
}
async function prepare(tx:Prisma.TransactionClient,schoolId:string,target:Target) {
  const school = await tx.school.findFirst({where:{id:schoolId,isActive:true},select:receiptSchoolSelect});
  if (!school) throw new NotFoundError("School unavailable.");
  let document:FeeDocument, studentId:string, eligible=true;
  if (target.kind==="RECEIPT") {
    const payments=await tx.feePayment.findMany({where:{receiptNumber:target.receiptNumber,academicYear:{schoolId},student:{section:{grade:{academicYear:{schoolId}}}}},include:{student:{select:receiptStudentSelect},feeCategory:{select:{name:true}},academicYear:{select:{yearBS:true}}},orderBy:[{createdAt:"asc"},{id:"asc"}]});
    if (!payments.length || new Set(payments.map(p=>p.studentId)).size!==1) throw new NotFoundError("Receipt unavailable.");
    const first=payments[0];
    studentId=first.studentId;
    const history=schoolProfile.safeParse(first.receiptSchool);
    const lines=payments.map(p=>({category:p.receiptCategoryName??p.feeCategory.name,amount:p.amount,month:p.paidMonth}));
    const corrections=payments.filter(p=>p.deletedAt);
    const gross=payments.reduce((a,p)=>a+feeMinorUnits(p.amount),0);
    const reversed=corrections.reduce((a,p)=>a+feeMinorUnits(p.amount),0);
    const timing=feeReceiptTiming(payments);
    const noncash=first.paymentMethod==="STUDENT_CREDIT";
    eligible=!first.externalReceipt && process.env.FEE_RECEIPT_PRINTING!=="disabled";
    document={title:noncash?(corrections.length===payments.length?"Voided student credit settlement":corrections.length?"Corrected student credit settlement":"Student credit settlement"):corrections.length===payments.length?"Voided fee receipt":corrections.length?"Corrected fee receipt":timing.feeTiming==="ADVANCE"?"Advance fee receipt":"Fee receipt",reference:target.receiptNumber,school:history.success&&history.data.name?{name:history.data.name,address:history.data.address,phone:history.data.phone}:school,
      student:(()=>{const r=receiptStudentDetails(first);return r.name&&r.className&&r.section?{name:r.name,className:r.className,section:r.section,rollNo:r.rollNo??null}:snapshotReceiptStudent(first.student);})(),date:first.paymentDate,method:noncash?"Refund credit applied (noncash)":first.paymentMethod,lines:[...lines,...corrections.map(p=>({category:p.receiptCategoryName??p.feeCategory.name,month:p.paidMonth,amount:-p.amount,correction:true}))],
      total:feeRupees(gross-reversed),totalLabel:noncash?(corrections.length?"Net credit applied":"Total credit applied"):corrections.length?"Net recorded":"Total received",note:noncash?"Student refund credit settlement; no new money was received.":corrections.length?"Includes recorded corrections. A correction does not itself move or refund money.":"Computer-generated receipt of the recorded school fee payment.",brand:feeDocumentBrand()};
  } else {
    studentId=target.studentId;
    if (target.dueDate) assertPostingDate(target.dueDate);
    const student=await tx.student.findFirst({where:{id:studentId,...activeStudent(schoolId),section:{grade:{academicYearId:target.academicYearId,academicYear:{schoolId}}}},select:{id:true}});
    if (!student) throw new NotFoundError("Student unavailable in this academic year.");
    const invoice=await buildInvoice(studentId,target.academicYearId,target.month,tx);
    eligible=!invoice.beforeFeeStart && invoice.grandTotal>0;
    document={title:"Fee notice",reference:target.month+" "+invoice.yearBS,school,student:invoice.student,date:todayInNepalBS(),period:target.month+" "+invoice.yearBS,dueDate:target.dueDate??null,
      lines:[...invoice.arrearItems,...invoice.currentItems,...invoice.otherItems].map(i=>({category:i.category,month:i.paidMonth??i.carriedFromMonth,amount:i.amount})),total:invoice.grandTotal,totalLabel:"Total due",
      note:"For payment information only; this is not proof of payment or a tax invoice. Contact the school with questions.",brand:feeDocumentBrand()};
  }
  // Scope both sides of the relation and require an active, accountant-verified guardian link.
  const linked=await tx.parentStudent.findMany({where:{studentId,student:activeStudent(schoolId),parent:{schoolId,role:"PARENT",parentPortalEnabled:true,isActive:true}},select:{relationship:true,parent:{select:{id:true,email:true}}},orderBy:{parentId:"asc"}});
  const recipients: {id:string;email:string;relationship:string|null;recordedContact?:true}[] = linked.map(l=>({id:l.parent.id,email:l.parent.email,relationship:l.relationship}));
  // A saved student contact is a manual-delivery suggestion, not a parent account
  // or a verified guardian link. The current same-school record is checked again
  // when reserving the send, and the accountant must explicitly confirm it.
  const profile=await tx.student.findFirst({where:{id:studentId,...activeStudent(schoolId)},select:{parentEmail:true}});
  const email=z.string().email().max(254).safeParse(profile?.parentEmail);
  if (email.success && !recipients.some(r=>r.email.toLowerCase()===email.data.toLowerCase())) {
    recipients.push({id:"profile-contact:"+studentId,email:email.data,relationship:null,recordedContact:true});
  }
  const suggestedRecipientId=email.success?recipients.find(r=>r.email.toLowerCase()===email.data.toLowerCase())?.id:null;
  return {document,recipients,suggestedRecipientId,eligible,fingerprint:hash(document),studentId};
}
async function history(tx:Prisma.TransactionClient,schoolId:string,target:Target) {
  const rows=await tx.auditLog.findMany({where:{entity:auditEntity,entityId:docKey(target),user:{schoolId}},orderBy:{createdAt:"desc"},take:25});
  return rows.map(r=>{const d=detailOf(r.detail);return {id:r.id,status:d.status,recipient:d.recipient,actor:d.actor,title:d.title,reference:d.reference,amount:d.amount,student:d.student,className:d.className,document:d.document,completedAt:d.completedAt??null,createdAt:r.createdAt};});
}
export async function previewDocument(schoolId:string,actor:AuthPayload,target:Target) {
  return inSchoolTransaction(schoolId,async tx=>{
    const p=await prepare(tx,schoolId,target);
    return {document:p.document,fingerprint:p.fingerprint,recipients:canSend(actor)?p.recipients:[],suggestedRecipientId:canSend(actor)?p.suggestedRecipientId:null,canSend:canSend(actor)&&p.eligible&&emailConfigured(),eligible:p.eligible,configured:emailConfigured(),history:await history(tx,schoolId,target)};
  });
}
// The WhatsApp composer is entirely manual: no delivery, provider call, or
// successful-send audit record is claimed by this preview.
export async function previewWhatsAppDocument(schoolId:string,actor:AuthPayload,target:Target) {
  if (!canSend(actor)) throw new ForbiddenError("Only an authorized accountant may prepare WhatsApp fee documents.");
  return inSchoolTransaction(schoolId,async tx=>{
    const p=await prepare(tx,schoolId,target);
    const profile=p.eligible?await tx.student.findFirst({
      where:{id:p.studentId,...activeStudent(schoolId)},
      select:{guardianName:true,guardianPhone:true,fatherName:true,fatherPhone:true,motherName:true,motherPhone:true},
    }):null;
    return {document:p.document,eligible:p.eligible,contacts:whatsappContacts(profile)};
  });
}
export async function sendDocument(schoolId:string,actor:AuthPayload,body:Send) {
  if (!canSend(actor)) throw new ForbiddenError("Only an authorized accountant may email fee documents.");
  if (!emailConfigured()) throw new BusinessRuleError("Email delivery is unavailable.");
  const auditId="fee-email-"+hash([schoolId,body.requestKey]);
  const reservation=await inSchoolTransaction(schoolId,async tx=>{
    await lockBooks(tx,schoolId);
    // Global serialization covers the manual-attempt quota, including failed and uncertain sends.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('zentara-fee-document-email-quota'))::text`;
    const staff=await tx.user.findFirst({where:{id:actor.userId,schoolId,role:"ACCOUNTANT",isActive:true,emailVerifiedAt:{not:null}},select:{email:true,school:{select:{subscription:true,isActive:true}}}});
    const access=getEntitlements(staff?.school?.subscription??null);
    if (!staff?.school?.isActive || !access.features.includes("ACCOUNTANT") || !access.features.includes("PARENT_PORTAL") || access.readOnly) throw new ForbiddenError("Accountant email access unavailable.");
    const p=await prepare(tx,schoolId,body.target);
    const recipient=p.recipients.find(r=>r.id===body.guardianId && r.email===body.recipient);
    if (!recipient) throw new ForbiddenError("That recipient has changed or is no longer available. Refresh and select a current contact.");
    if (recipient.recordedContact && body.confirmRecordedContact !== true) throw new BusinessRuleError("Verify the saved parent email address before sending.");
    if (!p.eligible) throw new BusinessRuleError("This document cannot be emailed.");
    if (body.fingerprint!==p.fingerprint) throw new ConflictError("The document changed. Review the updated amount before sending.");
    const existing=await tx.auditLog.findFirst({where:{id:auditId,entity:auditEntity,entityId:docKey(body.target),user:{schoolId}}});
    if(existing) {
      const d=detailOf(existing.detail);
      if (d.fingerprint!==p.fingerprint || d.guardianId!==recipient.id || d.recipient!==recipient.email) throw new ConflictError("This request was used for a different email.");
      return {replayed:true as const,status:d.status};
    }
    const cutoff=new Date(Date.now()-10*60*1000);
    const recent=await tx.auditLog.findMany({where:{entity:auditEntity,entityId:docKey(body.target),user:{schoolId},OR:[{createdAt:{gte:cutoff}},{detail:{path:["status"],equals:"UNKNOWN"}},{detail:{path:["status"],equals:"PENDING"}}]}});
    const duplicate=recent.find(r=>{const d=detailOf(r.detail);return d.fingerprint===p.fingerprint&&d.guardianId===recipient.id&&d.recipient===recipient.email&&d.status!=="REJECTED";});
    if (duplicate) return {replayed:true as const,status:detailOf(duplicate.detail).status};
    const [daily,monthly]=await Promise.all([
      tx.auditLog.count({where:{entity:auditEntity,createdAt:{gte:new Date(Date.now()-day)}}}),
      tx.auditLog.count({where:{entity:auditEntity,createdAt:{gte:new Date(Date.now()-30*day)}}}),
    ]);
    if (daily>=configuredLimit("FEE_DOCUMENT_EMAIL_DAILY_LIMIT",25,100) || monthly>=configuredLimit("FEE_DOCUMENT_EMAIL_MONTHLY_LIMIT",500,3000)) throw new BusinessRuleError("Manual fee email limit reached. Print or send through the parent app instead.");
    const detail={status:"PENDING",recipient:recipient.email,actor:staff.email,title:p.document.title,reference:p.document.reference,student:p.document.student.name,className:p.document.student.className+" "+p.document.student.section,period:p.document.period??null,amount:p.document.total,fingerprint:p.fingerprint,guardianId:recipient.id,recipientSource:recipient.recordedContact?"STUDENT_PROFILE":"LINKED_GUARDIAN",document:p.document};
    await tx.auditLog.create({data:{id:auditId,userId:actor.userId,entity:auditEntity,entityId:docKey(body.target),action:"FEE_DOCUMENT_EMAIL",detail:detail as unknown as Prisma.InputJsonObject}});
    return {replayed:false as const,detail,recipient:recipient.email,document:p.document};
  });
  if (reservation.replayed) return reservation;
  const outcome=await deliverFeeDocument(reservation.recipient,renderFeeDocumentEmail(reservation.document),auditId);
  await inSchoolTransaction(schoolId,tx=>tx.auditLog.updateMany({where:{id:auditId,entity:auditEntity,user:{schoolId}},data:{detail:{...reservation.detail,status:outcome.status,providerId:outcome.providerId??null,completedAt:new Date().toISOString()} as unknown as Prisma.InputJsonObject}}));
  return {status:outcome.status,replayed:false};
}
