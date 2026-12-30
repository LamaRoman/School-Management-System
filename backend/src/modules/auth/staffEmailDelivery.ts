import { env } from "../../config/env";

export function staffEmailDeliveryConfigured() {
  return !!(env.RESEND_API_KEY && env.RESEND_FROM);
}

export async function sendStaffAccountEmail(to: string, subject: string, text: string, html: string) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: env.RESEND_FROM, to: [to], subject, text, html }),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Resend returned HTTP ${response.status}`);
}
