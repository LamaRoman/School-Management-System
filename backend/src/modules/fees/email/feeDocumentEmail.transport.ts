import { env } from "../../../config/env";

export const emailConfigured = () => !!(env.RESEND_API_KEY && env.RESEND_FROM && process.env.FEE_DOCUMENT_EMAIL_DISABLED !== "true");
export async function deliverFeeDocument(to: string, content: { subject:string; text:string; html:string }, key:string): Promise<{status:"ACCEPTED"|"REJECTED"|"UNKNOWN";providerId?:string}> {
  if (!emailConfigured()) return {status:"REJECTED"};
  // Only called by a deliberate, audited send action; never a background worker.
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method:"POST", headers: {Authorization:`Bearer ${env.RESEND_API_KEY}`, "Content-Type":"application/json","Idempotency-Key":key},
      body:JSON.stringify({from:env.RESEND_FROM,to:[to],...content}),
      signal:AbortSignal.timeout(8000),
    });
    if (!response.ok) return {status:response.status >= 500 || response.status === 409 ? "UNKNOWN" : "REJECTED"};
    const data = await response.json() as {id?:unknown};
    return typeof data.id === "string" ? {status:"ACCEPTED",providerId:data.id} : {status:"UNKNOWN"};
  } catch { return {status:"UNKNOWN"}; }
}
