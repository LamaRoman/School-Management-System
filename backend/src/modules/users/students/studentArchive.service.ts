import { Prisma } from "@prisma/client";
import { BusinessRuleError } from "../../../errors/BusinessRuleError";
import { ConflictError } from "../../../errors/ConflictError";
import { NotFoundError } from "../../../errors/NotFoundError";
import logger from "../../../utils/logger";
import { lockBooks } from "../../accounting/accounting.service";
import { buildExamMonthMap, feeObligations, summarizeObligations, nepaliMonths } from "../../fees/billing/feeObligations.service";
import { todayInNepalBS } from "../../fees/payments/feeReceiptDate.service";
import { receiptStudentSelect, snapshotReceiptStudent } from "../../fees/payments/feeReceiptSnapshot.service";
import { creditBalance } from "../../inventory/studentCredit.service";
import { inSchoolTransaction } from "../../schools/schoolTransaction";
import { enqueueStudentPhotoCleanup,processStudentPhotoCleanup } from "./studentPhotoCleanup.service";

type Tx = Prisma.TransactionClient;
const studentScope = (schoolId: string, id: string) => ({ id, archivedAt: null, section: { grade: { academicYear: { schoolId } } } });
const placementSelect = { id: true, grade: { select: { id: true, academicYear: { select: { id: true, yearBS: true } } } } } as const;

async function inspect(tx: Tx, schoolId: string, id: string) {
  const student = await tx.student.findFirst({ where: studentScope(schoolId,id), select: {
    ...receiptStudentSelect, id: true, isActive: true, photo: true,
    section: { select: { ...placementSelect, name: true, grade: { select: { ...placementSelect.grade.select, name: true } } } },
    historicalPlacements: { select: { academicYearId: true, section: { select: placementSelect } } },
    feeStarts: { select: { academicYearId: true, month: true } },
  } });
  if (!student) throw new NotFoundError("Student not found or access denied");
  const [marks, attendanceDays, payments, notices, parentPaymentProofs, pendingProofs, creditEntries, credit, assignments, overrides, legacyAdmissions, deliveredNotices] = await Promise.all([
    tx.mark.count({where:{studentId:id}}),
    tx.dailyAttendance.count({where:{studentId:id}}),
    tx.feePayment.findMany({where:{studentId:id,academicYear:{schoolId}},select:{id:true,amount:true,feeCategoryId:true,academicYearId:true,paidMonth:true,deletedAt:true,receiptStudent:true}}),
    tx.feeNotice.findMany({where:{schoolId,studentId:id},select:{academicYearId:true}}),
    tx.parentPaymentProof.count({where:{schoolId,studentId:id}}),
    tx.parentPaymentProof.count({where:{schoolId,studentId:id,status:"PENDING"}}),
    tx.studentCreditEntry.count({where:{schoolId,studentId:id}}),
    creditBalance(tx,schoolId,id),
    tx.studentFeeAssignment.findMany({where:{studentId:id,academicYear:{schoolId}},include:{feeCategory:true}}),
    tx.studentFeeOverride.findMany({where:{studentId:id,academicYear:{schoolId}}}),
    tx.admission.findMany({where:{academicYear:{schoolId},status:"ENROLLED",studentId:null,studentName:{equals:student.name,mode:"insensitive"}},select:{id:true,studentName:true,dateOfBirth:true,guardianName:true,guardianPhone:true,appliedDate:true,applyingForGrade:{select:{name:true}},academicYear:{select:{yearBS:true}}},orderBy:{createdAt:"desc"},take:101}),
    tx.parentFeeNoticeDelivery.count({where:{schoolId,studentId:id}}),
  ]);
  const placements = new Map(student.historicalPlacements.map(p=>[p.academicYearId,p.section.grade]));
  placements.set(student.section.grade.academicYear.id, student.section.grade);
  const today = todayInNepalBS();
  const dues: {year:string;amount:number}[] = [];
  // Financial years must be attributable to a verified placement. Missing legacy
  // placement information is a review blocker rather than assuming the balance is zero.
  const financialYears = new Set([...payments,...notices,...assignments,...overrides,...student.feeStarts].map(row=>row.academicYearId));
  const missingPlacement = [...financialYears].some(year=>!placements.has(year));
  for (const [yearId,grade] of placements) {
    const year = grade.academicYear.yearBS;
    if (!/^\d{4}$/.test(year)) throw new ConflictError("The student's academic year must be reviewed before deletion.");
    const monthIndex = year === today.slice(0,4) ? Number(today.slice(5,7))-1 : year < today.slice(0,4) ? 11 : -1;
    const [rates,examDates] = await Promise.all([
      tx.feeStructure.findMany({where:{academicYearId:yearId,gradeId:grade.id,academicYear:{schoolId}}}),
      tx.examRoutine.findMany({where:{gradeId:grade.id},select:{examTypeId:true,examDate:true}}),
    ]);
    const obligations = feeObligations(rates,assignments.filter(a=>a.academicYearId===yearId),overrides.filter(a=>a.academicYearId===yearId),buildExamMonthMap(examDates),student.feeStarts.find(a=>a.academicYearId===yearId)?.month??1);
    const result = summarizeObligations(obligations,payments.filter(p=>p.academicYearId===yearId&&!p.deletedAt),monthIndex);
    if(result.balance>0) dues.push({year,amount:result.balance});
  }
  // Stock receivables must be settled even if their posting period is outside the current billing period.
  const stockDue=assignments.filter(a=>a.frequency==="STOCK").reduce((sum,a)=>sum.plus(Prisma.Decimal.max(new Prisma.Decimal(a.amount).minus(payments.filter(p=>p.feeCategoryId===a.feeCategoryId&&p.academicYearId===a.academicYearId&&!p.deletedAt).reduce((total,p)=>total.plus(p.amount),new Prisma.Decimal(0))),0)),new Prisma.Decimal(0));
  const blockers:string[]=[];
  if(dues.length) blockers.push("Settle outstanding fees: "+dues.map(d=>`${d.year} B.S. Rs ${d.amount.toFixed(2)}`).join(", ")+".");
  if(stockDue.gt(0)) blockers.push(`Settle or return outstanding stock charges (Rs ${stockDue.toFixed(2)}).`);
  if(!credit.isZero()) blockers.push(`Resolve the student's refund credit (Rs ${credit.toFixed(2)}).`);
  const advance=payments.filter(p=>!p.deletedAt&&p.paidMonth&&placements.has(p.academicYearId)).filter(p=> { const year=placements.get(p.academicYearId)!.academicYear.yearBS;return year>today.slice(0,4)||(year===today.slice(0,4)&&nepaliMonths.indexOf(p.paidMonth!)+1>Number(today.slice(5,7))); });
  if(advance.length) blockers.push("Resolve advance fees for future months before deleting the student.");
  if(pendingProofs) blockers.push("Review pending parent payment evidence first.");
  if(missingPlacement) blockers.push("Some historical financial records have no verified year placement. Review them before deleting the student.");
  const financialHistory=Boolean(payments.length||notices.length||parentPaymentProofs||creditEntries||assignments.length||overrides.length||deliveredNotices);
  return { student, payments, impact:{ studentId:student.id, name:student.name, className:student.section.grade.name, sectionName:student.section.name, rollNo:student.rollNo, marks, attendanceDays, feePayments:payments.length, feeAmount:payments.filter(p=>!p.deletedAt).reduce((n,p)=>n+p.amount,0), feeNotices:notices.length, stockCharges:assignments.filter(a=>a.frequency==="STOCK").length, parentPaymentProofs, creditEntries, refundCredit:credit.toFixed(2), financialHistory, legacyAdmissions:legacyAdmissions.length, legacyAdmissionCandidates:legacyAdmissions.slice(0,100), blockers } };
}

export async function getDeleteImpact(schoolId: string,id:string) {
  return inSchoolTransaction(schoolId,async tx=>(await inspect(tx,schoolId,id)).impact);
}

export async function remove(schoolId:string,userId:string,id:string,confirm:string,reason:string,legacyAdmissionIds:string[]=[]) {
  const deleted=await inSchoolTransaction(schoolId,async tx=>{
    await lockBooks(tx,schoolId);
    // Keep concurrent updates and financial posting from racing the final check.
    await tx.$queryRaw`SELECT s.id FROM students s JOIN sections sec ON sec.id=s.section_id JOIN grades g ON g.id=sec.grade_id JOIN academic_years y ON y.id=g.academic_year_id WHERE s.id=${id} AND y.school_id=${schoolId} AND s.archived_at IS NULL FOR UPDATE OF s`;
    const {student,payments,impact}=await inspect(tx,schoolId,id);
    if(confirm.trim()!==`DELETE ${student.name}`) throw new BusinessRuleError(`Type "DELETE ${student.name}" to confirm`);
    if(!reason.trim()) throw new BusinessRuleError("Enter a reason for permanent deletion.");
    if(impact.blockers.length) throw new ConflictError(impact.blockers.join(" "));
    // No journals, receipts, stock movement, fee assignments, refund entries or notices are deleted.
    // Old receipts without a snapshot retain the exact existing printed identity before roll numbers are released.
    if(impact.financialHistory) {
      for(const payment of payments) if(payment.receiptStudent===null) await tx.feePayment.update({where:{id:payment.id},data:{receiptStudent:snapshotReceiptStudent(student)}});
      await tx.mark.deleteMany({where:{studentId:id}});
      await tx.dailyAttendance.deleteMany({where:{studentId:id}});
      await tx.attendance.deleteMany({where:{studentId:id}});
      await tx.examAttendance.deleteMany({where:{studentId:id}});
      await tx.consolidatedResult.deleteMany({where:{studentId:id}});
      await tx.observationResult.deleteMany({where:{studentId:id}});
      await tx.seatAllocation.deleteMany({where:{studentId:id}});
      await tx.studentOptionalSubject.deleteMany({where:{studentId:id}});
      await tx.parentReportOverride.deleteMany({where:{schoolId,studentId:id}});
      await tx.parentStudent.deleteMany({where:{studentId:id}});
    }
    // Explicitly linked admissions and legacy candidates deliberately selected by the accountant.
    const selected=new Set(legacyAdmissionIds);
    if([...selected].some(a=>!impact.legacyAdmissionCandidates.some(c=>c.id===a))) throw new ConflictError("A selected admission changed or does not belong to this student. Review again.");
    const linkedPhotos=await tx.admissionPhoto.findMany({where:{admission:{academicYear:{schoolId},OR:[{studentId:id},{id:{in:[...selected]}}]}},select:{photo:true}});
    const cleanupQueued=await enqueueStudentPhotoCleanup(tx,schoolId,id,[student.photo,...linkedPhotos.map(p=>p.photo)]);
    if(selected.size) {
      const removed=await tx.admission.deleteMany({where:{id:{in:[...selected]},academicYear:{schoolId},status:"ENROLLED",studentId:null,studentName:{equals:student.name,mode:"insensitive"}}});
      if(removed.count!==selected.size)throw new ConflictError("A selected admission changed. Review again.");
    }
    await tx.admission.deleteMany({where:{studentId:id,academicYear:{schoolId}}});
    await tx.user.deleteMany({where:{studentId:id,schoolId}});
    if(impact.financialHistory) {
      await tx.student.update({where:studentScope(schoolId,id),data:{
        archivedAt:new Date(),isActive:false,rollNo:null,nameNp:null,dateOfBirth:null,symbolNumber:null,gender:null,
        fatherName:null,motherName:null,guardianName:null,guardianPhone:null,address:null,photo:null,
        fatherPhone:null,motherPhone:null,fatherOccupation:null,motherOccupation:null,foodAllergy:null,governmentStudentId:null,parentEmail:null,transportationRequired:null,medicalCondition:null,medicalDetails:null,
      }});
    } else await tx.student.delete({where:studentScope(schoolId,id)});
    await tx.auditLog.create({data:{userId,entity:"Student",entityId:id,action:"STUDENT_PERMANENTLY_DELETED",detail:{reason:reason.trim(),financialHistoryPreserved:impact.financialHistory,legacyAdmissionsNotLinked:impact.legacyAdmissions-selected.size,legacyAdmissionsExplicitlyRemoved:selected.size}}});
    return {...student,cleanupQueued};
  },{timeout:30000});
  if(deleted.cleanupQueued) void processStudentPhotoCleanup().catch(()=>logger.warn({studentId:id},"Student photo cleanup queued"));
  logger.info({studentId:id,by:userId},"Student profile permanently deleted");
  return deleted.name;
}
