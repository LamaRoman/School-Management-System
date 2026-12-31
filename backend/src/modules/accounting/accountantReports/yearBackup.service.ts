import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import { NotFoundError } from "../../../errors/NotFoundError";
import { ForbiddenError } from "../../../errors/ForbiddenError";
import { getSchoolEntitlements } from "../../subscriptions/subscription.service";
import { buildExamMonthMap, feeObligations, groupByKey, summarizeObligations } from "../../fees/billing/feeObligations.service";
import { todayInNepalBS } from "../../fees/payments/feeReceiptDate.service";

type Scalar = string | number | boolean | null;
type Sheet = { name: string; description: string; headers: string[]; rows: Scalar[][] };
function tab(name: string, description: string, headers: string[], records: object[]): Sheet {
  return { name, description, headers, rows: records.map(record => headers.map(key => {
    const value: unknown = (record as Record<string, unknown>)[key];
    if (value == null) return null;
    if (value instanceof Date) return value.toISOString();
    if (Prisma.Decimal.isDecimal(value)) return value.toString();
    if (["string", "number", "boolean"].includes(typeof value)) return value as Scalar;
    throw new Error("Unexpected non-scalar backup field");
  })) };
}

export async function yearBackup(schoolId: string, academicYearId: string) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT set_config('app.school_id', ${schoolId}, true)`;
    const year = await tx.academicYear.findFirst({ where: { id: academicYearId, schoolId }, select: {
      id: true, yearBS: true, startDate: true, endDate: true, isActive: true, school: { select: { name: true } },
    } });
    if (!year) throw new NotFoundError("Academic year not found");
    const entitlement = await getSchoolEntitlements(schoolId, tx);
    if (!entitlement.readableFeatures.includes("ACCOUNTANT")) throw new ForbiddenError("Accountant access is unavailable. Contact your school administrator.");
    const features = entitlement.readableFeatures;
    const scope = { academicYearId };
    const gradeScope = { grade: scope };
    const studentScope = { section: { grade: { academicYear: { schoolId } } } };
    // Include promoted students through the recorded historical placement, never next-year placements.
    const studentSelect = { id: true, name: true, nameNp: true, rollNo: true, sectionId: true, symbolNumber: true, gender: true,
      isActive: true, status: true, archivedAt: true, fatherName: true, motherName: true, guardianName: true, guardianPhone: true, address: true,
      fatherPhone: true, motherPhone: true, fatherOccupation: true, motherOccupation: true, foodAllergy: true, governmentStudentId: true, parentEmail: true, transportationRequired: true, medicalCondition: true, medicalDetails: true,
      feeStarts: { where: scope, select: { month: true } } } as const;
    const [current, history, grades, sections, subjects, exams, assignments, teachers, daily, attendance, examAttendance, marks, results,
      observationCategories, observations, categories, structures, overrides, individualFees, routines, payments, notices] = await Promise.all([
      tx.student.findMany({ where: { ...studentScope, section: { grade: scope } }, select: studentSelect }),
      tx.studentYearPlacement.findMany({ where: { ...scope, student: studentScope, section: gradeScope }, select: { sectionId: true, rollNo: true, student: { select: studentSelect } } }),
      tx.grade.findMany({ where: scope, select: { id: true, name: true, displayOrder: true } }),
      tx.section.findMany({ where: gradeScope, select: { id: true, name: true, gradeId: true } }),
      tx.subject.findMany({ where: gradeScope, select: { id: true, gradeId: true, name: true, nameNp: true, fullTheoryMarks: true, fullPracticalMarks: true, creditHour: true, isOptional: true } }),
      tx.examType.findMany({ where: scope, select: { id: true, name: true, isFinal: true, displayOrder: true } }),
      tx.teacherAssignment.findMany({ where: { section: gradeScope, teacher: { schoolId }, OR: [{ subjectId: null }, { subject: gradeScope }] }, select: { id: true, teacherId: true, sectionId: true, subjectId: true, isClassTeacher: true, isTemporary: true, expiresAt: true } }),
      tx.teacher.findMany({ where: { schoolId, ...(year.isActive ? {} : { assignments: { some: { section: gradeScope } } }) }, select: { id: true, name: true, nameNp: true, phone: true, email: true, isActive: true } }),
      tx.dailyAttendance.findMany({ where: { ...scope, student: studentScope }, select: { id: true, studentId: true, date: true, status: true, remarks: true } }),
      tx.attendance.findMany({ where: { ...scope, student: studentScope }, select: { id: true, studentId: true, totalDays: true, presentDays: true, absentDays: true } }),
      tx.examAttendance.findMany({ where: { examType: scope, student: studentScope }, select: { id: true, studentId: true, examTypeId: true, presentDays: true, totalDays: true, cumulativePresent: true, cumulativeTotal: true } }),
      tx.mark.findMany({ where: { ...scope, student: studentScope, subject: gradeScope, examType: scope }, select: { id: true, studentId: true, subjectId: true, examTypeId: true, theoryMarks: true, practicalMarks: true, isAbsent: true } }),
      tx.consolidatedResult.findMany({ where: { ...scope, student: studentScope, grade: scope }, select: { id: true, studentId: true, gradeId: true, totalGpa: true, totalPercentage: true, promoted: true, promotedTo: true, remarks: true } }),
      tx.observationCategory.findMany({ where: gradeScope, select: { id: true, gradeId: true, name: true, nameNp: true, isActive: true } }),
      tx.observationResult.findMany({ where: { ...scope, student: studentScope, examType: scope, category: gradeScope }, select: { id: true, studentId: true, categoryId: true, examTypeId: true, grade: true } }),
      tx.feeCategory.findMany({ where: { schoolId, OR: [{ feeStructures: { some: scope } }, { feePayments: { some: scope } }, { studentAssignments: { some: scope } }] }, select: { id: true, name: true, isActive: true } }),
      tx.feeStructure.findMany({ where: { ...scope, grade: scope, feeCategory: { schoolId } }, select: { id: true, gradeId: true, feeCategoryId: true, amount: true, frequency: true, examTypeId: true, monthChanges: true } }),
      tx.studentFeeOverride.findMany({ where: { ...scope, student: studentScope, feeCategory: { schoolId } }, select: { id: true, studentId: true, feeCategoryId: true, overrideAmount: true, discountType: true, discountPercent: true, monthChanges: true } }),
      tx.studentFeeAssignment.findMany({ where: { ...scope, student: studentScope, feeCategory: { schoolId } }, select: { id: true, studentId: true, feeCategoryId: true, amount: true, frequency: true, monthChanges: true } }),
      tx.examRoutine.findMany({ where: { grade: scope, examType: scope }, select: { gradeId: true, examTypeId: true, examDate: true } }),
      tx.feePayment.findMany({ where: { ...scope, student: studentScope, feeCategory: { schoolId } }, select: { id: true, studentId: true, feeCategoryId: true, amount: true, paidMonth: true, receiptNumber: true, paymentDate: true, paymentMethod: true, deletedAt: true, correctionDate: true, noticeId: true } }),
      tx.feeNotice.findMany({ where: { ...scope, schoolId, student: studentScope }, select: { id: true, studentId: true, month: true, reference: true, dueDate: true, issuedAt: true, cancelledAt: true, version: true } }),
    ]);
    const roster = new Map(current.map(s => [s.id, s]));
    for (const { student, sectionId, rollNo } of history) if (!roster.has(student.id)) roster.set(student.id, { ...student, sectionId, rollNo });
    const students = [...roster.values()].map(s=>({...s,status:s.archivedAt?"ARCHIVED_FINANCIAL_REFERENCE":s.status}));
    const gradeBySection = new Map(sections.map(s => [s.id, s.gradeId]));
    const structureByGrade = groupByKey(structures, s=>s.gradeId);
    const assignmentsByStudent = groupByKey(individualFees, s=>s.studentId);
    const overridesByStudent = groupByKey(overrides, s=>s.studentId);
    const paidByStudent = groupByKey(payments.filter(p=>!p.deletedAt), s=>s.studentId);
    const routineByGrade = groupByKey(routines, r=>r.gradeId);
    const today = todayInNepalBS();
    const monthIndex = today.slice(0,4) === year.yearBS ? Number(today.slice(5,7))-1 : today.slice(0,4) > year.yearBS ? 11 : -1;
    const balances = students.map(s=>{
      const gradeId = gradeBySection.get(s.sectionId) ?? "";
      const obligations = feeObligations(structureByGrade.get(gradeId) ?? [], assignmentsByStudent.get(s.id) ?? [],
        overridesByStudent.get(s.id) ?? [], buildExamMonthMap(routineByGrade.get(gradeId) ?? []), s.feeStarts[0]?.month ?? 1);
      const archiveDate=s.archivedAt?todayInNepalBS(s.archivedAt):null;
      const archiveMonthIndex=archiveDate ? (archiveDate.slice(0,4)===year.yearBS?Number(archiveDate.slice(5,7))-1:archiveDate.slice(0,4)>year.yearBS?11:-1):monthIndex;
      const b = summarizeObligations(obligations, paidByStudent.get(s.id) ?? [], Math.min(monthIndex,archiveMonthIndex));
      return { studentId:s.id, sectionId:s.sectionId, expected:b.expected, paidAllocated:b.paid, balance:b.balance, monthlyArrears:b.monthlyArrears };
    });
    // User accounts do not have an academic year. In a historical export include
    // only teachers with selected-year assignments, never later-year staff accounts.
    const staff = await tx.user.findMany({
      where: { schoolId, role: { in: ["ADMIN", "ACCOUNTANT", "TEACHER"] },
        ...(year.isActive ? {} : { teacherId: { in: assignments.map(a=>a.teacherId) } }) },
      select: { id:true, role:true, email:true, teacherId:true, isActive:true },
    });
    const sheets = [
      tab("Students","Placement for selected year; archived financial references retain only accounting identity.",["id","name","nameNp","rollNo","sectionId","symbolNumber","gender","isActive","status","governmentStudentId","foodAllergy","transportationRequired","medicalCondition","medicalDetails"],students),
      tab("Guardians","Latest student guardian records, no account credentials.",["id","fatherName","motherName","guardianName","guardianPhone","address","fatherPhone","motherPhone","fatherOccupation","motherOccupation","parentEmail"],students),
      tab("Teachers","Selected-year assigned teachers; active year includes unassigned teaching roster.",["id","name","nameNp","phone","email","isActive"],teachers),
      tab("Staff accounts","Current-year staff directory; historical accounts only when linked to selected-year teachers. No credentials.",["id","role","email","teacherId","isActive"],staff),
      tab("Teacher assignments","Assignments linked to selected-year classes.",["id","teacherId","sectionId","subjectId","isClassTeacher","isTemporary","expiresAt"],assignments),
      tab("Grades","Class records.",["id","name","displayOrder"],grades),
      tab("Sections","Section records.",["id","name","gradeId"],sections),
      tab("Subjects","Subject records.",["id","gradeId","name","nameNp","fullTheoryMarks","fullPracticalMarks","creditHour","isOptional"],subjects),
      tab("Exams","Exam types.",["id","name","isFinal","displayOrder"],exams),
      tab("Daily attendance","Dates are B.S.",["id","studentId","date","status","remarks"],daily),
      tab("Attendance totals","Saved annual totals.",["id","studentId","totalDays","presentDays","absentDays"],attendance),
      tab("Exam attendance","Frozen report-card attendance.",["id","studentId","examTypeId","presentDays","totalDays","cumulativePresent","cumulativeTotal"],examAttendance),
      tab("Marks","Raw theory/practical marks.",["id","studentId","subjectId","examTypeId","theoryMarks","practicalMarks","isAbsent"],marks),
      tab("Results","Saved consolidated results.",["id","studentId","gradeId","totalGpa","totalPercentage","promoted","promotedTo","remarks"],results),
      tab("Observation categories","Observation category definitions.",["id","gradeId","name","nameNp","isActive"],observationCategories),
      tab("Observations","Exam observation grades.",["id","studentId","categoryId","examTypeId","grade"],observations),
      tab("Fee categories","Categories used in selected year.",["id","name","isActive"],categories),
      tab("Fee structures","Latest defined rates; monthly change history omitted.",["id","gradeId","feeCategoryId","amount","frequency","examTypeId"],structures),
      tab("Fee discounts","Latest student discounts.",["id","studentId","feeCategoryId","overrideAmount","discountType","discountPercent"],overrides),
      tab("Individual fees","Latest individual fee rates.",["id","studentId","feeCategoryId","amount","frequency"],individualFees),
      tab("Fee balances","NPR; allocated payments against obligations due through selected year's elapsed month (past year: full year).",["studentId","sectionId","expected","paidAllocated","balance","monthlyArrears"],balances),
      tab("Payments and receipts","NPR; deletedAt/correctionDate indicate reversed entries; one row per receipt allocation.",["id","studentId","feeCategoryId","amount","paidMonth","receiptNumber","paymentDate","paymentMethod","deletedAt","correctionDate","noticeId"],payments),
      tab("Fee notices","Fee notice identifiers; no proof attachments.",["id","studentId","month","reference","dueDate","issuedAt","cancelledAt","version"],notices),
    ];
    if (features.includes("PARENT_PORTAL")) {
      const sent = await tx.$queryRaw<object[]>`SELECT id, student_id AS "studentId", parent_id AS "parentId", recipient, sender,
        created_at AS "sentAt", snapshot->'student'->>'name' AS "student", snapshot->'student'->>'className' AS "class",
        snapshot->'student'->>'section' AS "section", snapshot->>'month' AS month, snapshot->>'dueDate' AS "dueDate",
        snapshot->>'amount' AS amount, (snapshot->'items')::text AS items
        FROM parent_fee_notice_deliveries WHERE school_id=${schoolId} AND academic_year_id=${academicYearId} ORDER BY created_at,id`;
      sheets.push(tab("Sent fee notices","Private parent-app fee notices; amount at time of sending, not ledger total.",["id","studentId","parentId","recipient","sender","sentAt","student","class","section","month","dueDate","amount","items"],sent));
    }
    // Accounting documents have posting dates, not academicYearId. Use the school's configured BS range (or BS year).
    const dateRange = { gte: year.startDate?.replace(/-/g,"/") || `${year.yearBS}/01/01`, lte: year.endDate?.replace(/-/g,"/") || `${year.yearBS}/12/32` };
    const journalWhere = { schoolId, postingDate:dateRange };
    if (features.includes("ACCOUNTING")) {
      const [journals, lines, ledgers, credits] = await Promise.all([
        tx.accountingJournal.findMany({ where:journalWhere, select:{id:true,number:true,kind:true,postingDate:true,narration:true,feeReceiptNumber:true,fiscalRef:true} }),
        tx.accountingLine.findMany({ where:{schoolId,journal:journalWhere},select:{id:true,journalId:true,ledgerId:true,position:true,debit:true,credit:true} }),
        tx.accountingLedger.findMany({ where:{schoolId,lines:{some:{journal:journalWhere}}},select:{id:true,code:true,name:true,group:true} }),
        tx.studentCreditEntry.findMany({where:{schoolId,academicYearId},select:{id:true,studentId:true,academicYearId:true,journalId:true,kind:true,amount:true,reason:true,refundMethod:true,reversesRefundId:true}}),
      ]);
      sheets.push(tab("Journals","Posting-date range of selected year (B.S.).",["id","number","kind","postingDate","narration","feeReceiptNumber","fiscalRef"],journals),
        tab("Journal lines","NPR decimal amounts stored exactly as text.",["id","journalId","ledgerId","position","debit","credit"],lines),
        tab("Ledgers","Ledgers referenced by selected-year journals.",["id","code","name","group"],ledgers));
      if(credits.length)sheets.push(tab("Student refund credits","Signed credit movements; positive creates credit, negative applies or refunds it.",["id","studentId","academicYearId","journalId","kind","amount","reason","refundMethod","reversesRefundId"],credits));
    }
    if(features.includes("INVENTORY")) {
      const [documents,lines,items]=await Promise.all([
        tx.stockDocument.findMany({where:{schoolId,journal:journalWhere},select:{id:true,journalId:true,partyLedgerId:true,kind:true,externalRef:true,total:true,vatAmount:true,documentDate:true}}),
        tx.stockDocumentLine.findMany({where:{schoolId,document:{schoolId,journal:journalWhere}},select:{id:true,documentId:true,itemId:true,itemName:true,quantity:true,unitPrice:true,amount:true,cost:true,vatRate:true,vatAmount:true,discount:true}}),
        tx.stockItem.findMany({where:{schoolId,lines:{some:{document:{schoolId,journal:journalWhere}}}},select:{id:true,code:true,name:true,unit:true}}),
      ]);
      sheets.push(tab("Stock documents","Selected-year inventory documents; no evidence attachments.",["id","journalId","partyLedgerId","kind","externalRef","total","vatAmount","documentDate"],documents),
        tab("Stock lines","Exact decimal quantities and amounts as text.",["id","documentId","itemId","itemName","quantity","unitPrice","amount","cost","vatRate","vatAmount","discount"],lines),
        tab("Stock items","Referenced item catalog; not current quantity/value.",["id","code","name","unit"],items));
    }
    return { schoolId, schoolName:year.school.name, academicYearId, yearBS:year.yearBS, generatedAt:new Date().toISOString(), sheets };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout:60000 });
}
