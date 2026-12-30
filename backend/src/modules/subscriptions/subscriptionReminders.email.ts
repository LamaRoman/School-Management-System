/** Branded, network-independent HTML alternative for the exact policy text. */
const BRAND = "Zentara Shikshya";
const palette: Record<string, { label: string; foreground: string; background: string }> = {
  "Zentara Shikshya subscription renewal reminder": { label: "Renewal reminder", foreground: "#854d0e", background: "#fef3c7" },
  "Zentara Shikshya subscription grace period ending soon": { label: "Grace period ending", foreground: "#9a3412", background: "#ffedd5" },
  "Zentara Shikshya subscription ended": { label: "Subscription ended", foreground: "#991b1b", background: "#fee2e2" },
  "Zentara Shikshya trial ending soon": { label: "Trial ending soon", foreground: "#854d0e", background: "#fef3c7" },
  "Zentara Shikshya trial ended": { label: "Trial ended", foreground: "#1a3a5c", background: "#e5edf6" },
};
function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[character]!));
}
const dates = /(\b\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) \d{4}, \d{2}:\d{2} \(Nepal time\))/g;
function formatLines(value: string) {
  return value.split(dates).map((part, index) => index % 2 ? `<strong style="color:#1a3a5c;font-weight:700">${escapeHtml(part)}</strong>` : escapeHtml(part)).join("").replace(/\r?\n/g, "<br>");
}
export function renderSubscriptionReminderHtml(subject: string, text: string) {
  const status = (Object.prototype.hasOwnProperty.call(palette, subject) ? palette[subject] : undefined) ?? { label: "Subscription notice", foreground: "#1a3a5c", background: "#e5edf6" };
  const heading = subject.startsWith(`${BRAND} `) ? subject.slice(BRAND.length + 1) : subject;
  const title = heading.charAt(0).toUpperCase() + heading.slice(1);
  const paragraphs = text.split(/\r?\n\r?\n/).map((paragraph, index, all) => {
    const isPaymentNote = index === all.length - 1 && paragraph.startsWith("If your school has already paid");
    return isPaymentNote
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0 0;border:1px solid #dfe7ee;border-radius:8px;background:#f5f7fa"><tr><td style="padding:16px;color:#475569;font-size:14px;line-height:1.65;overflow-wrap:anywhere">${formatLines(paragraph)}</td></tr></table>`
      : `<p style="margin:0 0 18px;font-size:16px;line-height:1.65;color:#334155;overflow-wrap:anywhere">${formatLines(paragraph)}</p>`;
  }).join("");
  // This is the existing app text lockup (Zentara शिक्षा, navy and red), not an external image.
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head><body style="margin:0;padding:0;background:#f5f7fa;-webkit-text-size-adjust:100%;font-family:Arial,Helvetica,sans-serif;color:#334155"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f7fa"><tr><td align="center" style="padding:24px 12px"><!--[if mso]><table role="presentation" width="600" align="center"><tr><td><![endif]--><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #dfe7ee;border-radius:12px;border-collapse:separate"><tr><td style="padding:26px 24px 20px;border-bottom:1px solid #e5eaf0;border-top:4px solid #1a3a5c;border-radius:12px 12px 0 0"><div style="font-family:Georgia,serif;font-size:27px;font-weight:bold;line-height:1.35;color:#1a3a5c">Zentara <span lang="ne" style="color:#c8102e;font-family:Arial,sans-serif">शिक्षा</span></div><div style="font-size:12px;color:#526479;line-height:1.5;letter-spacing:0.4px">ZENTARA SHIKSHYA</div></td></tr><tr><td style="padding:26px 24px 30px"><span style="display:inline-block;padding:7px 12px;border-radius:6px;font-size:13px;font-weight:bold;line-height:1.4;color:${status.foreground};background:${status.background}">${status.label}</span><h1 style="margin:16px 0 22px;font-family:Arial,Helvetica,sans-serif;font-size:25px;font-weight:700;line-height:1.3;color:#172a40;overflow-wrap:anywhere">${escapeHtml(title)}</h1>${paragraphs}</td></tr><tr><td style="padding:20px 24px;border-top:1px solid #e5eaf0;background:#f8fafc;border-radius:0 0 12px 12px;color:#526479;font-size:12px;line-height:1.6"><strong style="color:#1a3a5c">Zentara Shikshya</strong><br>A product of Zentara Labs Pvt Ltd</td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
}
