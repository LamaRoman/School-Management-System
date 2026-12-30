import type { Prisma, SchoolSubscription, SubscriptionPlan } from '@prisma/client';
import { z } from 'zod';
import prisma from '../../utils/prisma';
import { BusinessRuleError } from '../../errors/BusinessRuleError';
import { NotFoundError } from '../../errors/NotFoundError';
import { ConflictError } from '../../errors/ConflictError';
import { DAY_MS, getEntitlements, higherPlan, planRank } from './subscription.policy';

export async function getSchoolEntitlements(schoolId: string, tx: Prisma.TransactionClient = prisma) {
  const [row, pro] = await Promise.all([tx.schoolSubscription.findUnique({ where: { schoolId } }), tx.subscriptionPlanConfig.findUnique({ where: { plan: 'PRO' } })]);
  return getEntitlements(row, new Date(), pro ? { galleryQuotaMb: pro.galleryQuotaMb, galleryImageMaxMb: pro.galleryImageMaxMb } : undefined);
}
export const planSchema = z.enum(['BASIC','STANDARD','PRO']);
const price = z.number().int().min(0).max(100_000_000);
export const planConfigSchema = z.object({ monthlyPrice: price, annualPrice: price, midMonthlyPrice: price, midAnnualPrice: price, largeMonthlyPrice: price, largeAnnualPrice: price, trialDays: z.number().int().min(0).max(365), galleryQuotaMb: z.number().int().min(0).max(10240), galleryImageMaxMb: z.number().int().min(1).max(15) }).strict();
export type PlanConfigInput = z.infer<typeof planConfigSchema>;
export function listPlanConfigs() { return prisma.subscriptionPlanConfig.findMany({ orderBy: { plan: 'asc' } }); }
export async function updatePlanConfig(plan: SubscriptionPlan, input: PlanConfigInput, actorId: string) {
  if (plan === 'BASIC' && input.trialDays !== 0) throw new BusinessRuleError('Trials are available only on Standard and Pro.');
  if (plan !== 'PRO' && input.galleryQuotaMb !== 0) throw new BusinessRuleError('Gallery is available only on Pro.');
  if (input.midMonthlyPrice < input.monthlyPrice || input.largeMonthlyPrice < input.midMonthlyPrice || input.midAnnualPrice < input.annualPrice || input.largeAnnualPrice < input.midAnnualPrice) throw new BusinessRuleError('Pricing bands must not decrease as student count increases.');
  return prisma.$transaction(async tx => {
    const before=await tx.subscriptionPlanConfig.findUniqueOrThrow({where:{plan}});
    const updated=await tx.subscriptionPlanConfig.update({where:{plan},data:input});
    await tx.auditLog.create({data:{userId:actorId,action:'SUBSCRIPTION_PLAN_CONFIG_UPDATED',entity:'SubscriptionPlanConfig',entityId:plan,detail:JSON.parse(JSON.stringify({before,after:updated}))}});
    return updated;
  });
}
const date = z.coerce.date();
export const subscriptionActionSchema = z.object({
  action: z.enum(['set_plan','renew','grant_trial','end_trial','extend_trial','shorten_trial','set_quota','schedule_plan','cancel_scheduled','set_staff_addon']),
  plan: planSchema.optional(), startAt: date.optional(), endAt: date.optional(), durationDays: z.number().int().min(1).max(365).optional(),
  graceDays: z.number().int().min(0).max(30).optional(), galleryQuotaMb: z.number().int().min(0).max(10240).nullable().optional(), galleryImageMaxMb: z.number().int().min(1).max(15).nullable().optional(), staffAttendanceAddon: z.boolean().optional(), staffAttendanceSeats: z.number().int().min(0).max(10000).optional(), amount: price.optional(), reference: z.string().trim().max(200).optional(), reason: z.string().trim().min(1).max(500),
}).strict();
export type SubscriptionAction = z.infer<typeof subscriptionActionSchema>;
const serialize = (x: SchoolSubscription | null) => x ? JSON.parse(JSON.stringify(x)) as Prisma.InputJsonValue : undefined;
export async function getSchoolSubscription(schoolId: string) {
  const [school, subscription, entitlements, events, studentCount] = await Promise.all([prisma.school.findUnique({ where: { id: schoolId }, select: { id: true } }),prisma.schoolSubscription.findUnique({ where: { schoolId } }), getSchoolEntitlements(schoolId), prisma.subscriptionEvent.findMany({ where: { schoolId }, orderBy: { createdAt: 'desc' }, take: 100 }), prisma.student.count({ where: { section: { grade: { academicYear: { schoolId, isActive: true } } }, isActive: true } })]);
  if (!school) throw new NotFoundError('School not found');
  return { subscription, entitlements, events, studentCount };
}
function requireDates(input: SubscriptionAction, fallbackStart: Date) {
  if (!input.plan || !input.endAt) throw new BusinessRuleError('Choose a plan and an end date.');
  const start = input.startAt ?? fallbackStart;
  if (input.endAt <= start) throw new BusinessRuleError('End date must be after start date.');
  return { plan: input.plan, start, end: input.endAt };
}
export async function updateSchoolSubscription(schoolId: string, actorId: string, input: SubscriptionAction) {
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM schools WHERE id = ${schoolId} FOR UPDATE`;
    const school = await tx.school.findUnique({ where: { id: schoolId }, select: { id: true, deleteAfter: true } });
    if (!school) throw new NotFoundError('School not found');
    if (school.deleteAfter) throw new ConflictError('School deletion has already been scheduled.');
    const before = await tx.schoolSubscription.findUnique({ where: { schoolId } });
    // Never convert legacy to a trial-only row through an incidental action. A deliberate paid assignment is required first.
    if ((!before || before.legacyAccess) && !['set_plan','renew','set_quota','set_staff_addon'].includes(input.action)) throw new BusinessRuleError('Assign the legacy school a paid plan first.');
    const now = new Date();
    const previous = getEntitlements(before, now);
    const base: Prisma.SchoolSubscriptionUncheckedCreateInput = { schoolId, legacyAccess: !before && ['set_quota','set_staff_addon'].includes(input.action), maxPlanEver: before?.maxPlanEver ?? 'PRO' };
    const existing = before ?? await tx.schoolSubscription.create({ data: base });
    let high = existing.maxPlanEver;
    if (existing.paidPlan && existing.periodStart && existing.periodStart <= now) high = higherPlan(high, existing.paidPlan);
    if (existing.nextPlan && existing.nextPeriodStart && existing.nextPeriodStart <= now) high = higherPlan(high, existing.nextPlan);
    if (existing.trialPlan && existing.trialStart && existing.trialStart <= now) high = higherPlan(high, existing.trialPlan);
    const data: Prisma.SchoolSubscriptionUncheckedUpdateInput = { maxPlanEver: high };
    // Compact a previously scheduled period only when an explicit action is performed. Reads resolve it without a cron.
    if (existing.nextPlan && existing.nextPeriodStart && existing.nextPeriodEnd && existing.nextPeriodStart <= now) {
      Object.assign(data, { paidPlan: existing.nextPlan, periodStart: existing.nextPeriodStart, periodEnd: existing.nextPeriodEnd, nextPlan: null, nextPeriodStart: null, nextPeriodEnd: null });
    }
    switch (input.action) {
      case 'set_plan':
      case 'renew': {
        const oldEnd = previous.periodEnd;
        const oldStart = previous.periodStart;
        const samePlan = !!previous.paidPlan && input.plan === previous.paidPlan;
        const trialPurchase = !!(input.plan && input.plan === existing.trialPlan && input.plan !== previous.paidPlan && existing.trialStart && existing.trialStart <= now);
        // The base term and its original grace continue even under a trial overlay.
        const continuous = !!(samePlan && oldStart && oldEnd && previous.graceEnd && now < previous.graceEnd && oldStart <= now);
        if (previous.paidPlan && oldEnd && oldEnd > now && !samePlan && !trialPurchase) throw new BusinessRuleError('Use Schedule plan to change a not-yet-expired paid plan.');
        const {plan,start: requestedStart,end} = requireDates(input, continuous ? oldEnd! : now);
        if (continuous && input.startAt && input.startAt.getTime() !== oldEnd!.getTime()) throw new BusinessRuleError('Renewal must begin exactly at the original paid expiration while paid access or grace is valid.');
        const start = continuous ? oldEnd! : requestedStart;
        if (end <= start) throw new BusinessRuleError('Paid end must follow the actual renewal start.');
        if (!continuous && previous.graceEnd && samePlan && now >= previous.graceEnd && start < previous.graceEnd) throw new BusinessRuleError('After grace, the renewed term must start on its recorded activation/payment date, not in the expired period.');
        if (trialPurchase) {
          // A running free trial cannot be retrospectively charged. A purchase
          // is effective on the recorded activation date (minute precision in UI).
          if (start.getTime() < (existing.trialEnd && existing.trialEnd <= now ? existing.trialEnd.getTime() : now.getTime() - 60_000) || start.getTime() > now.getTime()) throw new BusinessRuleError('Start the purchased plan on the actual activation date, not during a previously consumed free trial or in the future.');
          Object.assign(data,{trialPlan:null,trialStart:null,trialEnd:null});
        }
        if (input.action === 'renew' && oldEnd && samePlan && end <= oldEnd) throw new BusinessRuleError('Renewal must extend the existing paid period.');
        if (!continuous && input.action === 'renew' && start > now) throw new BusinessRuleError('Use Schedule plan to arrange future paid access.');
        Object.assign(data,{ legacyAccess:false,paidPlan:plan,periodStart:continuous?oldStart:start,periodEnd:end,graceDays:input.graceDays??existing.graceDays,nextPlan:null,nextPeriodStart:null,nextPeriodEnd:null });
        if ((continuous?oldStart!:start)<=now) data.maxPlanEver=higherPlan(high,plan);
        break;
      }
      case 'schedule_plan': {
        if (!previous.periodEnd || previous.periodEnd <= now) throw new BusinessRuleError('Use Set plan or Renew when paid access has ended.');
        const {plan,start,end}=requireDates(input, previous.periodEnd);
        if (start.getTime()!==previous.periodEnd.getTime()) throw new BusinessRuleError('Scheduled paid plan must begin at the current paid period end.');
        Object.assign(data,{nextPlan:plan,nextPeriodStart:start,nextPeriodEnd:end});
        break;
      }
      case 'cancel_scheduled': Object.assign(data,{nextPlan:null,nextPeriodStart:null,nextPeriodEnd:null}); break;
      case 'grant_trial': {
        if (!input.plan || input.plan==='BASIC') throw new BusinessRuleError('Trial must be Standard or Pro.');
        if (existing.trialEnd && existing.trialEnd>now) throw new ConflictError('An existing trial must be ended or extended first.');
        if (previous.paidPlan && ['ACTIVE','GRACE'].includes(previous.status) && planRank(input.plan)<=planRank(previous.paidPlan)) throw new BusinessRuleError('Choose a trial above the current paid plan.');
        const config=await tx.subscriptionPlanConfig.findUniqueOrThrow({where:{plan:input.plan}});
        const days=input.durationDays??config.trialDays;
        if (days<1) throw new BusinessRuleError('Set a positive trial duration.');
        const start=input.startAt??now;
        const end=new Date(start.getTime()+days*DAY_MS);
        if(end<=now) throw new BusinessRuleError('Trial expiry must be in the future.');
        Object.assign(data,{trialPlan:input.plan,trialStart:start,trialEnd:end});
        if(start<=now) data.maxPlanEver=higherPlan(high,input.plan);
        break;
      }
      case 'extend_trial': {
        if(!existing.trialPlan||!existing.trialStart||!existing.trialEnd||!input.durationDays||existing.trialEnd<=now) throw new BusinessRuleError('An ongoing or scheduled trial and extra days are required.');
        const end=new Date(existing.trialEnd.getTime()+input.durationDays*DAY_MS);
        if(end.getTime()-existing.trialStart.getTime()>365*DAY_MS) throw new BusinessRuleError('Trial cannot exceed 365 days.');
        data.trialEnd=end; break;
      }
      case 'shorten_trial': {
        if(!existing.trialPlan||!existing.trialStart||!existing.trialEnd||!input.durationDays||existing.trialEnd<=now) throw new BusinessRuleError('An ongoing or scheduled trial and days to subtract are required.');
        const end=new Date(existing.trialEnd.getTime()-input.durationDays*DAY_MS);
        if(end<=now||end<=existing.trialStart) throw new BusinessRuleError('Use End trial to terminate access immediately.');
        data.trialEnd=end; break;
      }
      case 'end_trial': Object.assign(data,{trialPlan:null,trialStart:null,trialEnd:null}); break;
      case 'set_quota': {
        if(input.galleryQuotaMb===undefined&&input.galleryImageMaxMb===undefined) throw new BusinessRuleError('Specify a gallery limit or image target.');
        if(input.galleryQuotaMb!==undefined) data.galleryQuotaMb=input.galleryQuotaMb;
        if(input.galleryImageMaxMb!==undefined) data.galleryImageMaxMb=input.galleryImageMaxMb;
        break;
      }
      case 'set_staff_addon': {
        if(input.staffAttendanceAddon===undefined) throw new BusinessRuleError('Choose whether to enable the staff attendance add-on.');
        data.staffAttendanceAddon=input.staffAttendanceAddon;
        data.staffAttendanceSeats=input.staffAttendanceAddon ? input.staffAttendanceSeats??Math.max(25,existing.staffAttendanceSeats) : 0;
        if(input.staffAttendanceAddon&&Number(data.staffAttendanceSeats)<1) throw new BusinessRuleError('Set a positive number of staff seats.');
        break;
      }
    }
    const after=await tx.schoolSubscription.update({where:{schoolId},data});
    await tx.subscriptionEvent.create({data:{schoolId,actorId,action:input.action,reason:input.reason,amount:input.amount,reference:input.reference,before:serialize(before),after:serialize(after)}});
  });
  return getSchoolSubscription(schoolId);
}
