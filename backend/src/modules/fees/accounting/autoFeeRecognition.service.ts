import { Prisma } from "@prisma/client";
import prisma from "../../../utils/prisma";
import logger from "../../../utils/logger";
import { lockBooks } from "../../accounting/accounting.service";
import { getSchoolEntitlements } from "../../subscriptions/subscription.service";
import { inSchoolTransaction } from "../../schools/schoolTransaction";
import { nepaliMonths } from "../billing/feeObligations.service";
import { todayInNepalBS } from "../payments/feeReceiptDate.service";
import { previewFeeRecognition, recognizeFeeMonth, type FeeRecognitionPeriod } from "./feeRecognition.service";
import { autoRecognitionConfig, type AutoRecognitionConfig } from "./autoFeeRecognition.config";

type Scope={schoolId:string;receiptNumber?:string};
type Candidate=FeeRecognitionPeriod & {yearBS:string;monthNumber:number};

/** Select only linked, not-yet-recognized monthly allocations in closed periods.
 * No images, student names, amounts or unlinked historical payments are loaded.
 */
async function candidates(today:string,from:string,scope?:Scope) {
  const schoolScope=scope?Prisma.sql`AND s.id=${scope.schoolId}`:Prisma.empty;
  const receiptScope=scope?.receiptNumber?Prisma.sql`AND p.receipt_number=${scope.receiptNumber}`:Prisma.empty;
  const currentMonth=today.slice(0,7),startMonth=from.slice(0,7);
  return prisma.$queryRaw<Candidate[]>`
    WITH periods AS (
      SELECT DISTINCT ay.school_id AS "schoolId",ay.id AS "academicYearId",ay.year_bs AS "yearBS",
        p.paid_month AS month,array_position(ARRAY[${Prisma.join(nepaliMonths)}]::text[],p.paid_month) AS "monthNumber",
        j.posting_date AS "receiptDate"
      FROM fee_payments p
      JOIN academic_years ay ON ay.id=p.academic_year_id
      JOIN schools s ON s.id=ay.school_id
      JOIN accounting_journals j ON j.school_id=s.id AND j.fee_receipt_number=p.receipt_number AND j.kind='RECEIPT'
      WHERE p.deleted_at IS NULL AND p.recognition_journal_id IS NULL AND p.amount>0
        AND p.paid_month IS NOT NULL AND s.is_active AND s.delete_after IS NULL
        AND ay.year_bs ~ '^[0-9]{4}$' AND j.posting_date<=${today}
        ${schoolScope} ${receiptScope}
    )
    SELECT DISTINCT "schoolId","academicYearId","yearBS",month,"monthNumber" FROM periods
    WHERE "monthNumber" IS NOT NULL AND ("yearBS"||'/'||lpad("monthNumber"::text,2,'0'))<${currentMonth}
      AND (("yearBS"||'/'||lpad("monthNumber"::text,2,'0'))>=${startMonth} OR "receiptDate">=${from})
    ORDER BY "schoolId","yearBS","monthNumber"
  `;
}

export async function runAutomaticFeeRecognition({config=autoRecognitionConfig(),today=todayInNepalBS(),scope}:{config?:AutoRecognitionConfig;today?:string;scope?:Scope}={}) {
  const result={posted:0,skipped:0,blocked:0};
  if(!config.enabled||!config.from||today<config.from)return result;
  // Only a closed month may post. The cutoff applies to EACH receipt's
  // recognition date (later of month-end and receipt date), not when the job runs.
  const options={today,notBefore:config.from,automatic:true,receiptNumber:scope?.receiptNumber};
  for(const candidate of await candidates(today,config.from,scope)) {
    const period:FeeRecognitionPeriod={schoolId:candidate.schoolId,academicYearId:candidate.academicYearId,month:candidate.month};
    try {
      const posted=await inSchoolTransaction(period.schoolId,async tx=>{
        await lockBooks(tx,period.schoolId);
        const school=await tx.school.findUnique({where:{id:period.schoolId},select:{isActive:true,deleteAfter:true}});
        if(!school?.isActive||school.deleteAfter)return 0;
        const access=await getSchoolEntitlements(period.schoolId,tx);
        if(access.readOnly||!access.features.includes("ACCOUNTING"))return 0;
        const {postingDates}=await previewFeeRecognition(tx,period,options);
        let count=0;
        // Never shift earlier income into a later late-payment date.
        for(const postingDate of postingDates) {
          const exactOptions={...options,postingDate};
          const preview=await previewFeeRecognition(tx,period,exactOptions);
          if(!preview.data.closed||!preview.selected.length)continue;
          const origin=await tx.accountingJournal.findFirst({
            where:{schoolId:period.schoolId,kind:"RECEIPT",feeReceiptNumber:{in:[...new Set(preview.selected.map(p=>p.receiptNumber))]}},
            orderBy:[{postingDate:"asc"},{number:"asc"}],select:{createdById:true},
          });
          // The original receipt actor is a referential anchor only. The new
          // voucher and audit log clearly identify automatic/system posting.
          if(!origin)continue;
          const posted=await recognizeFeeMonth(tx,period,preview.data.fingerprint,origin.createdById,exactOptions);
          if(posted.created)count++;
        }
        return count;
      },{timeout:scope?.receiptNumber?5000:60000,maxWait:2000});
      result.posted+=posted;
      if(!posted)result.skipped++;
    }catch {
      // A failed accounting period never prevents receipts or other schools from processing.
      // Leave the allocations unrecognized for a later retry/review.
      result.blocked++;
      logger.warn({schoolId:period.schoolId,academicYearId:period.academicYearId,month:period.month},"Automatic fee recognition blocked; review clearing balance and retry");
    }
  }
  return result;
}

/** Best-effort after the receipt transaction commits, never before. */
export async function autoRecognizeReceipt(schoolId:string,receiptNumber:string) {
  if(!autoRecognitionConfig().enabled)return;
  try{await runAutomaticFeeRecognition({scope:{schoolId,receiptNumber}});}
  catch{logger.warn({schoolId},"Automatic fee recognition deferred to next daily sweep");}
}
