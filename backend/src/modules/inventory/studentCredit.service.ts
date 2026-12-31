import { createHash } from "node:crypto";
import { Prisma, InventoryLedgerRole } from "@prisma/client";
import { ConflictError } from "../../errors/ConflictError";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { ForbiddenError } from "../../errors/ForbiddenError";
import { NotFoundError } from "../../errors/NotFoundError";
import { assertLiquidFunds, createJournal, lockBooks } from "../accounting/accounting.service";
import { todayInNepalBS } from "../fees/payments/feeReceiptDate.service";
import { inSchoolTransaction } from "../schools/schoolTransaction";
import { getSchoolEntitlements } from "../subscriptions/subscription.service";
import type { AuthPayload } from "../auth/auth";
import type { StudentStockScope } from "./studentStockCharges.service";

export const studentCreditMethod = "STUDENT_CREDIT";
export const studentCreditRole = InventoryLedgerRole.STUDENT_REFUND_CREDIT;
const zero = new Prisma.Decimal(0);

export async function assertCreditAccess(tx: Prisma.TransactionClient, schoolId: string, actor: AuthPayload) {
  if (actor.role !== "ACCOUNTANT" || actor.schoolId !== schoolId) throw new ForbiddenError("Only this school's accountant may handle student refund credit.");
  const access = await getSchoolEntitlements(schoolId, tx);
  if (access.readOnly || !access.features.includes("ACCOUNTING"))
    throw new ForbiddenError("Accounting access is required for student refund credit.");
}

export async function creditLedger(tx: Prisma.TransactionClient, schoolId: string) {
  const existing = await tx.accountingLedger.findUnique({ where: { schoolId_inventoryRole: { schoolId, inventoryRole: studentCreditRole } } });
  if (existing) return existing.id;
  const prefix = "INV-STUDENT-CREDIT";
  const used = new Set((await tx.accountingLedger.findMany({ where: { schoolId, code: { startsWith: prefix } }, select: { code: true } })).map(r=>r.code));
  let code = prefix;
  for (let i=2;used.has(code);i++) code=prefix+"-"+i;
  return (await tx.accountingLedger.create({data:{schoolId,code,name:"Student Refund Credits",group:"CURRENT_LIABILITIES",inventoryRole:studentCreditRole}})).id;
}

export async function creditBalance(tx: Prisma.TransactionClient, schoolId: string, studentId: string) {
  const result=await tx.studentCreditEntry.aggregate({where:{schoolId,studentId},_sum:{amount:true}});
  return result._sum.amount ?? zero;
}

type CreditKind = "RETURN"|"APPLICATION"|"REFUND"|"APPLICATION_REVERSAL";
export function recordCredit(tx:Prisma.TransactionClient, schoolId:string, scope:StudentStockScope, journalId:string,
  kind:CreditKind, amount:Prisma.Decimal, reason:string, refundMethod?:"CASH"|"BANK") {
  return tx.studentCreditEntry.create({data:{schoolId,...scope,journalId,kind,amount,reason,refundMethod}});
}

export async function creditDetails(tx:Prisma.TransactionClient, schoolId:string, studentId:string) {
  const [balance,entries]=await Promise.all([
    creditBalance(tx,schoolId,studentId),
    tx.studentCreditEntry.findMany({where:{schoolId,studentId},orderBy:{journal:{number:"desc"}},take:30,
      select:{id:true,kind:true,amount:true,reason:true,refundMethod:true,reversesRefundId:true,journal:{select:{fiscalRef:true,postingDate:true,createdAt:true,feeReceiptNumber:true,createdBy:{select:{email:true}}}}}}),
  ]);
  return {balance:balance.toFixed(2),history:entries.map(e=>({...e,amount:e.amount.toFixed(2)}))};
}

export async function refundStudentCredit(schoolId:string,actor:AuthPayload,body:StudentStockScope & {
  amount:Prisma.Decimal; ledgerId:string; requestKey:string; reason:string;
}) {
  return inSchoolTransaction(schoolId,async tx=>{
    await lockBooks(tx,schoolId);
    await assertCreditAccess(tx,schoolId,actor);
    const {studentId,academicYearId,amount,ledgerId,reason}=body;
    const date=todayInNepalBS();
    const requestKey="student-credit-refund:"+body.requestKey;
    const requestHash=createHash("sha256").update(JSON.stringify({studentId,academicYearId,amount:amount.toFixed(2),ledgerId,reason})).digest("hex");
    const prior=await tx.accountingJournal.findUnique({where:{schoolId_requestKey:{schoolId,requestKey}},select:{id:true,fiscalRef:true,requestHash:true,studentCreditEntries:{select:{id:true}}}});
    if(prior){
      if(prior.requestHash!==requestHash||!prior.studentCreditEntries.length)throw new ConflictError("This refund request was already used with other details.");
      return {created:false,reference:prior.fiscalRef,balance:(await creditBalance(tx,schoolId,studentId)).toFixed(2)};
    }
    const [student,year,ledger]=await Promise.all([
      tx.student.findFirst({where:{id:studentId,archivedAt:null,section:{grade:{academicYear:{schoolId}}}},select:{name:true}}),
      tx.academicYear.findFirst({where:{id:academicYearId,schoolId,isActive:true,yearBS:date.slice(0,4)},select:{id:true}}),
      tx.accountingLedger.findFirst({where:{schoolId,id:ledgerId,inventoryRole:null,group:{in:["CASH_IN_HAND","BANK_ACCOUNTS"]}},select:{id:true,name:true,group:true}}),
    ]);
    if(!student||!year)throw new NotFoundError("Choose this school's student and active academic year.");
    if(!ledger)throw new BusinessRuleError("Choose this school's cash or bank account.");
    if(amount.lte(0)||amount.gt(await creditBalance(tx,schoolId,studentId)))throw new ConflictError("Refund exceeds this student's available refund credit.");
    await assertLiquidFunds(tx,schoolId,ledger,date,amount);
    const liability=await creditLedger(tx,schoolId);
    const journal=await createJournal(tx,{schoolId,kind:"PAYMENT",postingDate:date,
      narration:"Student refund · "+student.name+" · "+reason,createdById:actor.userId,requestKey,requestHash,
      lines:[{ledgerId:liability,debit:amount,credit:zero},{ledgerId:ledger.id,debit:zero,credit:amount}]});
    await recordCredit(tx,schoolId,{studentId,academicYearId},journal.id,"REFUND",amount.negated(),reason,ledger.group==="BANK_ACCOUNTS"?"BANK":"CASH");
    return {created:true,reference:journal.fiscalRef,balance:(await creditBalance(tx,schoolId,studentId)).toFixed(2)};
  },{timeout:15000});
}

// Correct an erroneously recorded refund; never delete the original cash voucher.
// The accountant confirms no refund money actually left the account.
export async function correctStudentRefund(schoolId:string,actor:AuthPayload,entryId:string,reason:string) {
  return inSchoolTransaction(schoolId,async tx=>{
    await lockBooks(tx,schoolId);
    await assertCreditAccess(tx,schoolId,actor);
    const entry=await tx.studentCreditEntry.findFirst({where:{schoolId,id:entryId,kind:"REFUND",student:{archivedAt:null}},
      select:{studentId:true,academicYearId:true,amount:true,refundMethod:true,journal:{select:{fiscalRef:true,lines:{select:{ledgerId:true,debit:true,credit:true}}}}}});
    if(!entry)throw new NotFoundError("Student refund not found.");
    const requestKey="student-refund-correction:"+entryId;
    const requestHash=createHash("sha256").update(JSON.stringify({entryId,reason})).digest("hex");
    const prior=await tx.accountingJournal.findUnique({where:{schoolId_requestKey:{schoolId,requestKey}},select:{fiscalRef:true,requestHash:true}});
    if(prior){
      if(prior.requestHash!==requestHash)throw new ConflictError("This refund was already corrected.");
      return{created:false,reference:prior.fiscalRef,balance:(await creditBalance(tx,schoolId,entry.studentId)).toFixed(2)};
    }
    const date=todayInNepalBS();
    const currentYear=await tx.academicYear.findFirst({where:{schoolId,isActive:true,yearBS:date.slice(0,4)},select:{id:true}});
    if(!currentYear)throw new ConflictError("An active academic year is required to correct the refund.");
    const amount=entry.amount.negated();
    const liability=await creditLedger(tx,schoolId);
    const paid=entry.journal.lines.find(l=>l.credit.eq(amount));
    if(entry.journal.lines.length!==2||!paid||!entry.journal.lines.some(l=>l.ledgerId===liability&&l.debit.eq(amount)))
      throw new ConflictError("Refund accounting requires review before correction.");
    const journal=await createJournal(tx,{schoolId,kind:"JOURNAL",postingDate:date,narration:"Student refund correction · "+entry.journal.fiscalRef+" · "+reason,
      createdById:actor.userId,requestKey,requestHash,lines:[{ledgerId:paid.ledgerId,debit:amount,credit:zero},{ledgerId:liability,debit:zero,credit:amount}]});
    await tx.studentCreditEntry.create({data:{schoolId,studentId:entry.studentId,academicYearId:currentYear.id,journalId:journal.id,
      kind:"REFUND_REVERSAL",amount,reason,refundMethod:entry.refundMethod,reversesRefundId:entryId}});
    return{created:true,reference:journal.fiscalRef,balance:(await creditBalance(tx,schoolId,entry.studentId)).toFixed(2)};
  },{timeout:15000});
}
