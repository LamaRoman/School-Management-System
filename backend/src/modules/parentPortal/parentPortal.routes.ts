import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";
import { authenticate, authorize, getSchoolId } from "../auth/auth";
import { inSchoolTransaction } from "../schools/schoolTransaction";
import { BusinessRuleError } from "../../errors/BusinessRuleError";
import { ForbiddenError } from "../../errors/ForbiddenError";
import { ConflictError } from "../../errors/ConflictError";
import { NotFoundError } from "../../errors/NotFoundError";
import { studentLedger } from "../fees/billing/feeLedger.service";
import { autoRecognizeReceipt } from "../fees/accounting/autoFeeRecognition.service";
import { collectPayments } from "../fees/payments/feePayment.service";
import { canonicalBankReference,findSchoolBankReference } from "../fees/payments/feePayment.repository";
import { collectPaymentsSchema, ledgerQuery } from "../fees/fee.validation";
import { nepaliMonths } from "../fees/billing/feeObligations.service";
import { lockBooks } from "../accounting/accounting.service";
import { todayInNepalBS } from "../fees/payments/feeReceiptDate.service";
import { buildReportCardHtml } from "../reportCardPreview/reportCardHtml";
import {getColumnSettings,getObservations} from "../reportCardPreview/reportCardPreview.service";
import { buildFinalReportData, buildTermReportData, serializeReport } from "../exams/reportCards/reportCard.service";
import { sendSuccess } from "../../shared/http/response";

import { deliverySchema, sendParentFeeNotices, listSentFeeNotices, listChildFeeNotices } from "./parentFeeNotices.service";

const router = Router();
router.use(authenticate);
router.use((_req,res,next)=>{res.set("Cache-Control","private, no-store");next()});
const schoolStudent = (schoolId:string) => ({ isActive:true, status:"ACTIVE" as const, section:{grade:{academicYear:{schoolId}}} });
const childSelect = {id:true,name:true,rollNo:true,sectionId:true,section:{select:{name:true,grade:{select:{id:true,name:true,academicYearId:true,academicYear:{select:{yearBS:true}}}}}}} as const;
const proofSelect = { id:true,reference:true,amount:true,status:true,receiptNumber:true,reviewedAt:true,reason:true,createdAt:true,studentId:true,academicYearId:true,student:{select:{name:true}},parent:{select:{email:true}} } as const;
const config = async()=> (await prisma.parentPortalConfig.findUnique({where:{id:1}}))?.receiptMaxKb ?? 20;
const canonicalRef = canonicalBankReference;
const sourceImage = z.string().max(4_000_000);
const id = z.string().min(1).max(100);
async function child(schoolId:string,parentId:string,studentId:string) {
  const link = await prisma.parentStudent.findFirst({where:{parentId,studentId,parent:{schoolId,role:"PARENT",parentPortalEnabled:true,isActive:true},student:schoolStudent(schoolId)},select:{student:{select:childSelect}}});
  if(!link) throw new NotFoundError("Child not linked to this account.");
  return link.student;
}
export function hasDueFees(ledger:Awaited<ReturnType<typeof studentLedger>>,yearBS:string,todayBS:string) {
  const [year,month]=todayBS.split("/").map(Number);
  const through=Number(yearBS)<year?12:Number(yearBS)>year?0:month;
  return ledger.monthGrid.some(row=>row.monthIndex<=through&&row.totalDue-row.totalPaid>0.005)||ledger.fixedFees.some(row=>nepaliMonths.indexOf(row.dueMonth)+1<=through&&row.amount-row.paid>0.005);
}
async function reportAllowed(schoolId:string,studentId:string,examId:string,yearId:string,yearBS:string,ledger?:Awaited<ReturnType<typeof studentLedger>>) {
  const school=await prisma.school.findUniqueOrThrow({where:{id:schoolId},select:{parentReportFeeRequired:true}});
  if(!school.parentReportFeeRequired)return true;
  if(await inSchoolTransaction(schoolId,tx=>tx.parentReportOverride.findUnique({where:{schoolId_studentId_examTypeId:{schoolId,studentId,examTypeId:examId}}})))return true;
  return !hasDueFees(ledger??await studentLedger(schoolId,{studentId},ledgerQuery({academicYearId:yearId})),yearBS,todayInNepalBS());
}
function imageBytes(value:string) {
  const match=/^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if(!match) throw new BusinessRuleError("Choose a PNG, JPEG or WebP image.");
  const bytes=Buffer.from(match[1],"base64");
  if(bytes.length>2_800_000 || bytes.toString("base64")!==match[1]) throw new BusinessRuleError("Invalid image or image exceeds 2.8 MB.");
  return bytes;
}
export async function optimizeProof(data:string,maxKb:number) {
  const limit=maxKb*1000;
  try {
    const input=sharp(imageBytes(data),{limitInputPixels:16_000_000,failOn:"warning"});
    const meta=await input.metadata();
    if(!meta.width||!meta.height||!["png","jpeg","webp"].includes(meta.format??"")||(meta.pages??1)>1) throw new Error("unsupported image");
    // Trim blank outer borders, never crop receipt text deliberately. Try lossless first.
    const raw=await input.rotate().flatten({background:"#fff"}).trim({background:"#fff",threshold:5}).toBuffer();
    const lossless=await sharp(raw).png({compressionLevel:9,palette:false}).toBuffer();
    if(lossless.length<limit)return "data:image/png;base64,"+lossless.toString("base64");
    const webp=await sharp(raw).webp({lossless:true,effort:6}).toBuffer();
    if(webp.length<limit)return "data:image/webp;base64,"+webp.toString("base64");
    // Preserve dimensions, avoid low quality or aggressive downsampling.
    for(const quality of [95,92,90,88,85]) {
      const out=await sharp(raw).webp({quality,effort:6}).toBuffer();
      if(out.length<limit)return "data:image/webp;base64,"+out.toString("base64");
    }
  } catch(e) {
    if(e instanceof BusinessRuleError) throw e;
    throw new BusinessRuleError("Could not read this receipt image. Upload a clear, valid image.");
  }
  throw new BusinessRuleError("Receipt cannot fit under "+maxKb+" KB while preserving readable detail. Crop out unrelated blank space or ask the accountant for help.");
}
router.get("/config",authorize("SUPER_ADMIN"),async(_req,res)=>sendSuccess(res,{receiptMaxKb:await config()}));
router.put("/config",authorize("SUPER_ADMIN"),async(req,res)=>{
  const {receiptMaxKb}=z.object({receiptMaxKb:z.number().int().min(5).max(1024)}).parse(req.body);
  await prisma.$transaction(async tx=>{const prior=await tx.parentPortalConfig.findUnique({where:{id:1}});await tx.parentPortalConfig.upsert({where:{id:1},create:{id:1,receiptMaxKb},update:{receiptMaxKb}});await tx.auditLog.create({data:{userId:req.user!.userId,entity:"ParentPortalConfig",entityId:"1",action:"PARENT_RECEIPT_LIMIT_CHANGED",detail:{before:prior?.receiptMaxKb??20,after:receiptMaxKb}}});});
  sendSuccess(res,{receiptMaxKb});
});
// A small indexed aggregate, independent of the paid-fee ledger and images.
router.get("/management/payment-proof-summary",authorize("ACCOUNTANT"),async(req,res)=>{
  const schoolId=getSchoolId(req);
  const result=await inSchoolTransaction(schoolId,tx=>tx.parentPaymentProof.aggregate({where:{schoolId,status:"PENDING"},_count:{_all:true},_sum:{amount:true}}));
  sendSuccess(res,{pendingCount:result._count._all,pendingAmount:result._sum.amount?.toString()??"0"});
});
router.get("/management",authorize("ACCOUNTANT"),async(req,res)=>{
  const schoolId=getSchoolId(req);
  const [parents,students,school,proofs,receiptMaxKb]=await Promise.all([
    prisma.user.findMany({where:{schoolId,role:"PARENT",parentPortalEnabled:true},select:{id:true,email:true,isActive:true,parentLinks:{where:{student:schoolStudent(schoolId)},select:{studentId:true,relationship:true,student:{select:{name:true}}}}},orderBy:{email:"asc"}}),
    prisma.student.findMany({where:schoolStudent(schoolId),select:childSelect,orderBy:{name:"asc"}}),
    prisma.school.findUniqueOrThrow({where:{id:schoolId},select:{parentBankQr:true,parentBankLabel:true}}),
    inSchoolTransaction(schoolId,async tx=>{
      // Oldest pending proofs are always visible first, even if newer reviewed rows exceed the display limit.
      const pending=await tx.parentPaymentProof.findMany({where:{schoolId,status:"PENDING"},select:proofSelect,orderBy:[{createdAt:"asc"},{id:"asc"}],take:200});
      const reviewed=pending.length<200?await tx.parentPaymentProof.findMany({where:{schoolId,status:{not:"PENDING"}},select:proofSelect,orderBy:[{createdAt:"desc"},{id:"desc"}],take:200-pending.length}):[];
      return [...pending,...reviewed];
    }),
    config(),
  ]);
  sendSuccess(res,{parents,students,school,proofs,receiptMaxKb});
});
router.post("/management/accounts",authorize("ACCOUNTANT"),async(req,res)=>{
  const schoolId=getSchoolId(req),actor=req.user!;
  const {email,studentIds,relationship}=z.object({email:z.string().trim().email().toLowerCase(),studentIds:z.array(id).min(1).max(30),relationship:z.enum(["FATHER","MOTHER","GUARDIAN"])}).parse(req.body);
  const ids=[...new Set(studentIds)];
  const password=randomBytes(18).toString("base64url"),hashed=await bcrypt.hash(password,12);
  const parent=await inSchoolTransaction(schoolId,async tx=>{
    if(await tx.user.findFirst({where:{email:{equals:email,mode:"insensitive"}},select:{id:true}}))throw new ConflictError("Email already in use. Retired or existing accounts are not reactivated.");
    if(await tx.student.count({where:{...schoolStudent(schoolId),id:{in:ids}}})!==ids.length)throw new ForbiddenError("Choose only active students in this school.");
    const account=await tx.user.create({data:{email,password:hashed,role:"PARENT",schoolId,parentPortalEnabled:true,needsManualPasswordSetup:true,parentLinks:{create:ids.map(studentId=>({studentId,relationship}))}},select:{id:true,email:true}});
    await tx.auditLog.create({data:{userId:actor.userId,action:"PARENT_ACCOUNT_VERIFIED",entity:"User",entityId:account.id,detail:{studentIds:ids,relationship}}});
    return account;
  });
  sendSuccess(res,{...parent,temporaryPassword:password});
});
router.put("/management/accounts/:id/children",authorize("ACCOUNTANT"),async(req,res)=>{
  const schoolId=getSchoolId(req),actor=req.user!;
  const {studentIds,relationship}=z.object({studentIds:z.array(id).max(30),relationship:z.enum(["FATHER","MOTHER","GUARDIAN"])}).parse(req.body);
  const ids=[...new Set(studentIds)];
  await inSchoolTransaction(schoolId,async tx=>{
    const account=await tx.user.findFirst({where:{id:req.params.id,schoolId,role:"PARENT",parentPortalEnabled:true}});
    if(!account)throw new NotFoundError("Parent account not found.");
    if(await tx.student.count({where:{...schoolStudent(schoolId),id:{in:ids}}})!==ids.length)throw new ForbiddenError("Choose only active students in this school.");
    await tx.parentStudent.deleteMany({where:{parentId:account.id}});
    await tx.parentStudent.createMany({data:ids.map(studentId=>({studentId,parentId:account.id,relationship}))});
    await tx.auditLog.create({data:{userId:actor.userId,action:"PARENT_LINKS_CHANGED",entity:"User",entityId:account.id,detail:{studentIds:ids,relationship}}});
  });
  sendSuccess(res,{updated:true});
});
router.post("/management/accounts/:id/reset",authorize("ACCOUNTANT"),async(req,res)=>{
  const schoolId=getSchoolId(req),password=randomBytes(18).toString("base64url"),hashed=await bcrypt.hash(password,12);
  await inSchoolTransaction(schoolId,async tx=>{
    const account=await tx.user.findFirst({where:{id:req.params.id,schoolId,role:"PARENT",parentPortalEnabled:true}});
    if(!account)throw new NotFoundError("Parent account not found.");
    await tx.user.update({where:{id:account.id},data:{password:hashed,needsManualPasswordSetup:true,sessionVersion:{increment:1}}});
    await tx.refreshToken.deleteMany({where:{userId:account.id}});
    await tx.loginAttempt.deleteMany({where:{email:account.email}});
    await tx.auditLog.create({data:{userId:req.user!.userId,entity:"User",entityId:account.id,action:"PARENT_PASSWORD_RESET"}});
  });sendSuccess(res,{temporaryPassword:password});
});
router.put("/report-admin/bank-qr",authorize("ADMIN"),async(req,res)=>{
  const schoolId=getSchoolId(req);const {label,image}=z.object({label:z.string().trim().min(1).max(200),image:sourceImage}).parse(req.body);
  let png:Buffer;
  try{png=await sharp(imageBytes(image),{limitInputPixels:4_000_000,failOn:"warning"}).rotate().png({compressionLevel:9}).toBuffer()}catch{throw new BusinessRuleError("Upload a clear PNG/JPEG/WebP bank QR image.")};
  if(png.length>300*1024)throw new BusinessRuleError("Bank QR image must fit under 300 KB without quality reduction.");
  await inSchoolTransaction(schoolId,async tx=>{
    await tx.school.update({where:{id:schoolId},data:{parentBankLabel:label,parentBankQr:"data:image/png;base64,"+png.toString("base64")}});
    await tx.auditLog.create({data:{userId:req.user!.userId,entity:"School",entityId:schoolId,action:"PARENT_BANK_QR_CHANGED",detail:{label}}});
  });sendSuccess(res,{updated:true});
});
router.post("/management/fee-notices",authorize("ACCOUNTANT"),async(req,res)=>{
  sendSuccess(res,await sendParentFeeNotices(getSchoolId(req),req.user!.userId,deliverySchema.parse(req.body)));
});
router.get("/management/fee-notices",authorize("ADMIN","ACCOUNTANT"),async(req,res)=>{
  const {academicYearId,before}=z.object({academicYearId:id,before:id.optional()}).parse(req.query);
  sendSuccess(res,await listSentFeeNotices(getSchoolId(req),academicYearId,before));
});
router.get("/family",authorize("PARENT"),async(req,res)=>{
  const schoolId=getSchoolId(req);
  const [children,school,receiptMaxKb]=await Promise.all([
    prisma.parentStudent.findMany({where:{parentId:req.user!.userId,student:schoolStudent(schoolId)},select:{relationship:true,student:{select:childSelect}}}),
    prisma.school.findUniqueOrThrow({where:{id:schoolId},select:{name:true,parentBankQr:true,parentBankLabel:true}}),config()
  ]);
  sendSuccess(res,{children,school,receiptMaxKb});
});
router.get("/family/:childId",authorize("PARENT"),async(req,res)=>{
  const schoolId=getSchoolId(req),parentId=req.user!.userId,student=await child(schoolId,parentId,req.params.childId);
  const yearId=student.section.grade.academicYearId,today=todayInNepalBS();
  const [attendance,homework,notices,reports,ledger,proofs,feeNotices]=await Promise.all([
    prisma.dailyAttendance.findMany({where:{studentId:student.id,academicYearId:yearId},select:{date:true,status:true},orderBy:{date:"desc"},take:90}),
    prisma.homework.findMany({where:{sectionId:student.sectionId,academicYearId:yearId,isActive:true},select:{id:true,title:true,description:true,assignedDate:true,dueDate:true,subject:{select:{name:true}}},orderBy:{assignedDate:"desc"},take:50}),
    prisma.notice.findMany({where:{createdBy:{schoolId},targetAudience:"ALL",isPublished:true,publishDate:{lte:today},AND:[{OR:[{expiryDate:null},{expiryDate:{gte:today}}]},{OR:[{gradeId:null},{gradeId:student.section.grade.id}]}]},select:{id:true,title:true,content:true,publishDate:true},orderBy:{publishDate:"desc"},take:50}),
    prisma.examResultStatus.findMany({where:{sectionId:student.sectionId,status:"PUBLISHED",examType:{academicYearId:yearId,academicYear:{schoolId}}},select:{examType:{select:{id:true,name:true,isFinal:true}}}}),
    studentLedger(schoolId,{studentId:student.id},ledgerQuery({academicYearId:yearId})),
    inSchoolTransaction(schoolId,tx=>tx.parentPaymentProof.findMany({where:{schoolId,parentId,studentId:student.id},select:proofSelect,orderBy:{createdAt:"desc"},take:50})),
    listChildFeeNotices(schoolId,parentId,student.id),
  ]);
  const eligibleReports=await Promise.all(reports.map(async x=>({...x.examType,available:await reportAllowed(schoolId,student.id,x.examType.id,yearId,student.section.grade.academicYear.yearBS,ledger)})));
  sendSuccess(res,{student,attendance,homework,notices,reports:eligibleReports,ledger,proofs,feeNotices});
});
router.get(["/family/:childId/reports/:examId","/family/:childId/reports/:examId/card"],authorize("PARENT"),async(req,res)=>{
  const schoolId=getSchoolId(req),student=await child(schoolId,req.user!.userId,req.params.childId);
  const published=await prisma.examResultStatus.findFirst({where:{examTypeId:req.params.examId,status:"PUBLISHED",sectionId:student.sectionId,examType:{academicYearId:student.section.grade.academicYearId,academicYear:{schoolId}}},include:{examType:{select:{isFinal:true}}}});
  if(!published)throw new NotFoundError("Published report not found.");
  if(!await reportAllowed(schoolId,student.id,req.params.examId,student.section.grade.academicYearId,student.section.grade.academicYear.yearBS))throw new ForbiddenError("This report is withheld until due fees are settled or the school administrator grants an exception.");
  const data=published.examType.isFinal?await buildFinalReportData(student.id,student.section.grade.academicYearId,schoolId):await buildTermReportData(student.id,req.params.examId,schoolId);
  if(!data)throw new NotFoundError("Published report is unavailable.");
  const observations=await getObservations(student.id,req.params.examId,data._gradeId);
  if(req.path.endsWith("/card")) {
    const mode=z.enum(["color","bw"]).default("color").parse(req.query.mode);
    sendSuccess(res,{html:buildReportCardHtml(data,mode,await getColumnSettings(schoolId),observations),paperSize:data.paperSize});
  } else sendSuccess(res,{...serializeReport(data, (await getColumnSettings(schoolId)).showPromotion),observations});
});
router.post("/family/:childId/proofs",authorize("PARENT"),async(req,res)=>{
  const schoolId=getSchoolId(req),parentId=req.user!.userId,student=await child(schoolId,parentId,req.params.childId);
  const {reference,amount,image}=z.object({reference:z.string().trim().min(3).max(100),amount:z.number().positive().max(500000).refine(a=>new Prisma.Decimal(a).decimalPlaces()<=2),image:sourceImage}).parse(req.body);
  const school=await prisma.school.findUniqueOrThrow({where:{id:schoolId},select:{parentBankQr:true}});
  if(!school.parentBankQr)throw new BusinessRuleError("The school has not configured bank payment details.");
  const referenceKey=canonicalRef(reference), optimized=await optimizeProof(image,await config());
  const proof=await inSchoolTransaction(schoolId,async tx=>{
    if(!await tx.parentStudent.findFirst({where:{parentId,studentId:student.id,student:schoolStudent(schoolId)}}))throw new ForbiddenError("Child link no longer active.");
    const existing=await tx.parentPaymentProof.findUnique({where:{schoolId_referenceKey:{schoolId,referenceKey}}});
    if(existing)throw new ConflictError("That bank reference was already submitted.");
    await lockBooks(tx,schoolId);
    const prior=await findSchoolBankReference(tx,schoolId,referenceKey);
    if(prior)throw new ConflictError("That bank reference was already recorded.");
    const created=await tx.parentPaymentProof.create({data:{schoolId,parentId,studentId:student.id,academicYearId:student.section.grade.academicYearId,reference,referenceKey,amount,image:optimized},select:proofSelect});
    await tx.auditLog.create({data:{userId:parentId,entity:"ParentPaymentProof",entityId:created.id,action:"PARENT_PAYMENT_SUBMITTED",detail:{amount,reference}}});
    return created;
  });sendSuccess(res,proof);
});
router.get("/family/:childId/proofs/:proofId",authorize("PARENT"),async(req,res)=>{
  const schoolId=getSchoolId(req),student=await child(schoolId,req.user!.userId,req.params.childId);
  const proof=await inSchoolTransaction(schoolId,tx=>tx.parentPaymentProof.findFirst({where:{id:req.params.proofId,schoolId,parentId:req.user!.userId,studentId:student.id},select:{image:true}}));
  if(!proof)throw new NotFoundError("Payment proof not found.");sendSuccess(res,proof);
});
router.get("/management/proofs/:id",authorize("ACCOUNTANT"),async(req,res)=>{
  const schoolId=getSchoolId(req),proof=await inSchoolTransaction(schoolId,tx=>tx.parentPaymentProof.findFirst({where:{id:req.params.id,schoolId},select:{...proofSelect,image:true}}));
  if(!proof)throw new NotFoundError("Payment proof not found.");
  const ledger=await studentLedger(schoolId,{studentId:proof.studentId},ledgerQuery({academicYearId:proof.academicYearId}));
  sendSuccess(res,{proof,ledger});
});
router.post("/management/proofs/:id/review",authorize("ACCOUNTANT"),async(req,res)=>{
  const schoolId=getSchoolId(req),actor=req.user!,data=z.object({decision:z.enum(["ACCEPT","REJECT"]),reason:z.string().trim().min(3).max(500),confirmedBankDeposit:z.literal(true).optional(),paymentDate:z.string().optional(),items:collectPaymentsSchema.shape.items.optional()}).parse(req.body);
  const result=await inSchoolTransaction(schoolId,async tx=>{
    // Serialize with accounting and purge in the same order; fee posting and status share one transaction.
    await lockBooks(tx,schoolId);
    await tx.$queryRaw`SELECT id FROM parent_payment_proofs WHERE id=${req.params.id} AND school_id=${schoolId} FOR UPDATE`;
    const proof=await tx.parentPaymentProof.findFirst({where:{id:req.params.id,schoolId}});
    if(!proof)throw new NotFoundError("Payment proof not found.");
    if(proof.status!=="PENDING")throw new ConflictError("This payment proof has already been reviewed.");
    let receiptNumber:string|null=null;
    if(data.decision==="ACCEPT"){
      if(!data.confirmedBankDeposit||!data.items?.length)throw new BusinessRuleError("Confirm the deposit in the school's bank account and allocate the amount.");
      const amount=data.items.reduce((a,b)=>a.plus(b.amount),new Prisma.Decimal(0));
      if(!amount.equals(proof.amount))throw new BusinessRuleError("Allocated fees must equal the verified deposit.");
      await lockBooks(tx,schoolId);
      // School-wide duplicate detection (even if previously collected against another child).
      if(await findSchoolBankReference(tx,schoolId,proof.referenceKey))throw new ConflictError("Reference already posted to fees.");
      const body=collectPaymentsSchema.parse({studentId:proof.studentId,academicYearId:proof.academicYearId,paymentDate:data.paymentDate??todayInNepalBS(),paymentMethod:"BANK",externalReceipt:proof.referenceKey,requestKey:"parent-proof-"+proof.id,remarks:data.reason,items:data.items});
      const posted=await collectPayments(schoolId,req.ip,actor,body,tx);
      if(!("receiptNumber" in posted)||!posted.receiptNumber)throw new ConflictError("Could not create an official receipt; review the fee ledger.");
      receiptNumber=posted.receiptNumber;
    }
    const updated=await tx.parentPaymentProof.update({where:{id:proof.id},data:{status:data.decision==="ACCEPT"?"ACCEPTED":"REJECTED",reviewedById:actor.userId,reviewedAt:new Date(),reason:data.reason,receiptNumber},select:proofSelect});
    await tx.auditLog.create({data:{userId:actor.userId,entity:"ParentPaymentProof",entityId:proof.id,action:"PARENT_PAYMENT_"+updated.status,detail:{reason:data.reason,receiptNumber}}});
    return updated;
  },{timeout:20000});
  if(result.status==="ACCEPTED"&&result.receiptNumber&&data.items?.some(item=>item.paidMonth))await autoRecognizeReceipt(schoolId,result.receiptNumber);
  sendSuccess(res,result);
});
router.get("/report-admin",authorize("ADMIN"),async(req,res)=>{
  const schoolId=getSchoolId(req);
  const [school,statuses,students,overrides]=await Promise.all([
    prisma.school.findUniqueOrThrow({where:{id:schoolId},select:{parentReportFeeRequired:true,parentBankQr:true,parentBankLabel:true}}),
    prisma.examResultStatus.findMany({where:{section:{grade:{academicYear:{schoolId,isActive:true}}},examType:{academicYear:{schoolId}},status:{in:["READY","PUBLISHED"]}},select:{id:true,status:true,sectionId:true,section:{select:{name:true,grade:{select:{name:true}}}},examTypeId:true,examType:{select:{name:true}}}}),
    prisma.student.findMany({where:schoolStudent(schoolId),select:childSelect,orderBy:{name:"asc"}}),
    inSchoolTransaction(schoolId,tx=>tx.parentReportOverride.findMany({where:{schoolId},select:{studentId:true,examTypeId:true,reason:true}})),
  ]);sendSuccess(res,{school,statuses,students,overrides});
});
router.put("/report-admin/rule",authorize("ADMIN"),async(req,res)=>{
  const schoolId=getSchoolId(req),{requirePaid,reason}=z.object({requirePaid:z.boolean(),reason:z.string().trim().min(3).max(500)}).parse(req.body);
  await inSchoolTransaction(schoolId,async tx=>{
    await tx.school.update({where:{id:schoolId},data:{parentReportFeeRequired:requirePaid}});
    await tx.auditLog.create({data:{userId:req.user!.userId,entity:"School",entityId:schoolId,action:"PARENT_REPORT_FEE_RULE",detail:{requirePaid,reason}}});
  });sendSuccess(res,{updated:true});
});
router.put("/report-admin/publication/:id",authorize("ADMIN"),async(req,res)=>{
  const schoolId=getSchoolId(req),{publish,reason}=z.object({publish:z.boolean(),reason:z.string().trim().min(3).max(500)}).parse(req.body);
  await inSchoolTransaction(schoolId,async tx=>{
    const row=await tx.examResultStatus.findFirst({where:{id:req.params.id,section:{grade:{academicYear:{schoolId}}},examType:{academicYear:{schoolId}}}});
    if(!row)throw new NotFoundError("Result not found.");
    if(publish&&row.status!=="READY")throw new ConflictError("Only results marked ready may be published.");
    if(!publish&&row.status!=="PUBLISHED")throw new ConflictError("Result is not published.");
    const updated=await tx.examResultStatus.updateMany({where:{id:row.id,status:row.status},data:{status:publish?"PUBLISHED":"READY",publishedById:publish?req.user!.userId:null,publishedAt:publish?new Date():null}});
    if(!updated.count)throw new ConflictError("Result status changed; refresh.");
    await tx.auditLog.create({data:{userId:req.user!.userId,entity:"ExamResultStatus",entityId:row.id,action:publish?"PARENT_REPORT_PUBLISHED":"PARENT_REPORT_UNPUBLISHED",detail:{reason}}});
  });sendSuccess(res,{updated:true});
});
router.put("/report-admin/override",authorize("ADMIN"),async(req,res)=>{
  const schoolId=getSchoolId(req),{studentId,examTypeId,allow,reason}=z.object({studentId:id,examTypeId:id,allow:z.boolean(),reason:z.string().trim().min(3).max(500)}).parse(req.body);
  await inSchoolTransaction(schoolId,async tx=>{
    const student=await tx.student.findFirst({where:{...schoolStudent(schoolId),id:studentId},select:childSelect});
    if(!student)throw new NotFoundError("Student not found.");
    if(!await tx.examResultStatus.findFirst({where:{sectionId:student.sectionId,examTypeId,status:"PUBLISHED",examType:{academicYearId:student.section.grade.academicYearId,academicYear:{schoolId}}}}))throw new ConflictError("An unpublished result can never be overridden.");
    const key={schoolId,studentId,examTypeId};
    if(allow)await tx.parentReportOverride.upsert({where:{schoolId_studentId_examTypeId:key},create:{...key,reason,actorId:req.user!.userId},update:{reason,actorId:req.user!.userId}});
    else await tx.parentReportOverride.deleteMany({where:key});
    await tx.auditLog.create({data:{userId:req.user!.userId,entity:"Student",entityId:studentId,action:allow?"PARENT_REPORT_FEE_OVERRIDE":"PARENT_REPORT_FEE_OVERRIDE_REVOKED",detail:{examTypeId,reason}}});
  });sendSuccess(res,{updated:true});
});
export default router;
