"use client";
import useSWR from "swr";
export const PENDING_PAYMENT_PROOFS_KEY="/parent-portal/management/payment-proof-summary";
export const PAYMENT_PROOFS_HREF="/accountant/parents#payment-proofs";
export type PendingPaymentProofs={pendingCount:number;pendingAmount:string};
export function usePendingPaymentProofs(enabled:boolean) {
  // Shared within the accountant workspace, no polling or image fetch.
  return useSWR<PendingPaymentProofs>(enabled?PENDING_PAYMENT_PROOFS_KEY:null,{refreshInterval:0,dedupingInterval:2000,revalidateOnFocus:true});
}
