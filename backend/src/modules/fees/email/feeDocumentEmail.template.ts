export const feeDocumentBrand = () => ({
  name: "Zentara Shikshya",
  website: "https://www.zentaralabs.com",
  phone: (process.env.ZENTARA_SUPPORT_PHONE ?? "+977 9761154213").trim().slice(0, 80) || null,
});

export type DocumentLine = { category: string; amount: number; month?: string | null; correction?: boolean };
export type FeeDocument = {
  title: string; reference: string; school: { name: string; address?: string | null; phone?: string | null };
  student: { name: string; className: string; section: string; rollNo: number | null };
  date: string; period?: string; method?: string | null; dueDate?: string | null;
  lines: DocumentLine[]; total: number; totalLabel: string; note: string;
  brand: ReturnType<typeof feeDocumentBrand>;
};
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const money = (n: number) => "Rs " + n.toLocaleString("en-NP", {minimumFractionDigits:2, maximumFractionDigits:2});
export function renderFeeDocumentEmail(d: FeeDocument) {
  const subject = `${d.title} · ${d.school.name}`.replace(/[\r\n]/g, " ").slice(0, 180);
  const details = [
    ["Reference", d.reference], ["Student", d.student.name], ["Class", d.student.className + " — " + d.student.section],
    ["Roll", d.student.rollNo == null ? null : String(d.student.rollNo)], ["Date (BS)",d.date],
    ["Period",d.period], ["Payment method",d.method], ["Due date (BS)",d.dueDate],
  ].filter(([, v]) => v != null && v !== "");
  const lineName = (l: DocumentLine) => l.category + (l.month ? " (" + l.month + ")" : "") + (l.correction ? " — reversed" : "");
  const text = [
    d.school.name, [d.school.address, d.school.phone].filter(Boolean).join(" · "), d.title,
    ...details.map(([k,v])=>k+": "+v), ...d.lines.map(l=>lineName(l)+": "+money(l.amount)),
    d.totalLabel+": "+money(d.total), d.note, "Powered by Zentara Shikshya", d.brand.website, d.brand.phone,
  ].filter(Boolean).join("\n");
  const notice = d.title === "Fee notice";
  const studentIdentity = `<div style="padding:0 0 3px"><div style="font-size:12px;color:#0f766e;letter-spacing:.4px;text-transform:uppercase;font-weight:bold">Student details</div><div style="font-size:18px;font-weight:bold;line-height:1.35;margin-top:5px;color:#193a5b;overflow-wrap:anywhere">${esc(d.student.name)}</div><div style="font-size:14px;color:#334155;margin-top:3px">${esc(d.student.className)} · Section ${esc(d.student.section)}${d.student.rollNo == null ? "" : " · Roll " + esc(d.student.rollNo)}</div></div>`;
  const noticeDetails = `${studentIdentity}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;font-size:13px"><tr><td valign="top" style="color:#526479;padding:3px 8px 3px 0">Fee period<br><strong style="font-size:15px;color:#193a5b">${esc(d.period||d.reference)}</strong></td><td valign="top" style="text-align:right;color:#526479;padding:3px 0">Notice issued (BS)<br><strong style="font-size:15px;color:#193a5b">${esc(d.date)}</strong></td></tr>${d.dueDate ? `<tr><td colspan="2" style="padding-top:9px;color:#92400e">Payment deadline (BS): <strong>${esc(d.dueDate)}</strong></td></tr>` : ""}</table>`;
  const methodNames: Record<string,string> = {CASH:"Cash",BANK:"Bank transfer",ONLINE:"Digital",CHEQUE:"Cheque"};
  const method = d.method ? (methodNames[d.method.toUpperCase()] ?? d.method) : null;
  const receiptDetails = `${studentIdentity}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;font-size:13px;table-layout:fixed"><tr><td width="54%" valign="top" style="padding:3px 8px 3px 0;color:#526479">Receipt no.<br><strong style="font-size:14px;color:#193a5b;overflow-wrap:anywhere;word-wrap:break-word">${esc(d.reference)}</strong></td><td width="46%" valign="top" style="padding:3px 0;text-align:right;color:#526479">Payment date (BS)<br><strong style="font-size:14px;color:#193a5b">${esc(d.date)}</strong>${method?" · "+esc(method):""}</td></tr></table>`;
  // An invoice-style document: a teal header, horizontal rules and a
  // right-aligned total block. Actual fee allocations remain unchanged.
  const billingTable = `<table aria-label="Fee billing table" width="100%" cellpadding="0" cellspacing="0" style="width:100%;font-size:14px;border-collapse:collapse"><thead><tr style="background:#0f766e;color:#ffffff"><th scope="col" align="left" width="49%" style="padding:11px 10px;background:#0f766e;color:#ffffff">Fee particulars</th><th scope="col" align="left" width="22%" style="padding:11px 6px;background:#0f766e;color:#ffffff">Month</th><th scope="col" align="right" width="29%" style="padding:11px 10px;background:#0f766e;color:#ffffff">Amount (Rs)</th></tr></thead><tbody>${d.lines.map(l=>`<tr><td style="padding:12px 10px;border-bottom:1px solid #dce4e6;overflow-wrap:anywhere">${esc(l.category)}${l.correction?'<br><span style="font-size:11px;color:#92400e">Reversed</span>':""}</td><td style="padding:12px 6px;border-bottom:1px solid #dce4e6;color:#526479;white-space:nowrap">${esc(l.month||"—")}</td><td align="right" style="padding:12px 10px;border-bottom:1px solid #dce4e6;font-variant-numeric:tabular-nums">${money(l.amount).replace("Rs ","")}</td></tr>`).join("")}</tbody><tfoot><tr><td colspan="3" align="right" style="padding:16px 0 0"><table role="presentation" cellpadding="0" cellspacing="0" width="66%" align="right" style="background:#0f766e;color:white"><tr><th scope="row" align="left" style="padding:11px 9px;color:white;background:#0f766e;font-size:14px">${esc(d.totalLabel.toUpperCase())}</th><td align="right" style="padding:11px 9px;color:white;background:#0f766e;font-size:15px;font-weight:bold;white-space:nowrap">${money(d.total)}</td></tr></table></td></tr></tfoot></table>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#f3f6f8;font-family:Arial,sans-serif;color:#193a5b"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:white;border:1px solid #dfe7ee;border-top:4px solid #0f766e;border-radius:12px">
<tr><td style="padding:24px 24px 16px"><h1 style="margin:0;font-size:25px">${esc(d.school.name)}</h1><p style="margin:6px 0;color:#526479;font-size:13px">${esc([d.school.address,d.school.phone].filter(Boolean).join(" · "))}</p><h2 style="font-size:20px;color:#0f766e;margin:20px 0 12px">${esc(d.title)}</h2>${notice ? noticeDetails : receiptDetails}</td></tr>
<tr><td style="padding:6px 24px 20px">${billingTable}<p style="font-size:13px;color:#526479;line-height:1.5">${esc(d.note)}</p></td></tr>
<tr><td style="padding:18px 24px;border-top:1px solid #e5eaf0;background:#f8fafc;text-align:center"><div style="font-size:12px;color:#526479">Powered by</div><div style="font-family:Georgia,serif;font-weight:bold;font-size:24px;color:#193a5b">Zentara <span lang="ne" style="font-family:Arial,sans-serif;color:#c8102e">शिक्षा</span></div><div style="font-size:12px;color:#526479">Zentara Shikshya · A product of Zentara Labs Pvt Ltd</div><div style="margin-top:5px;font-size:12px"><a href="${esc(d.brand.website)}" style="color:#0f766e">${esc(d.brand.website.replace("https://",""))}</a>${d.brand.phone ? " · " + esc(d.brand.phone) : ""}</div></td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}
