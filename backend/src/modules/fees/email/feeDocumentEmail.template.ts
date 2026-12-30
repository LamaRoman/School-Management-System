export const feeDocumentBrand = () => ({
  name: "Zentara Shikshya",
  website: "https://school.zentaralabs.com",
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
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#f3f6f8;font-family:Arial,sans-serif;color:#193a5b"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:white;border:1px solid #dfe7ee;border-top:4px solid #0f766e;border-radius:12px">
<tr><td style="padding:24px 24px 16px"><h1 style="margin:0;font-size:25px">${esc(d.school.name)}</h1><p style="margin:6px 0;color:#526479;font-size:13px">${esc([d.school.address,d.school.phone].filter(Boolean).join(" · "))}</p><h2 style="font-size:20px;color:#0f766e;margin:20px 0 12px">${esc(d.title)}</h2><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">${details.map(([k,v])=>`<tr><td style="padding:4px 0;color:#526479">${esc(k)}</td><td style="padding:4px 0;text-align:right;font-weight:bold">${esc(v)}</td></tr>`).join("")}</table></td></tr>
<tr><td style="padding:6px 24px 20px"><table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;border-collapse:collapse"><thead><tr style="background:#eef5f4"><th align="left" style="padding:10px">Particulars</th><th align="right" style="padding:10px">Amount</th></tr></thead><tbody>${d.lines.map(l=>`<tr><td style="padding:9px;border-bottom:1px solid #e5eaf0">${esc(lineName(l))}</td><td align="right" style="padding:9px;border-bottom:1px solid #e5eaf0">${money(l.amount)}</td></tr>`).join("")}</tbody></table><p style="padding:14px;background:#e4f3f0;font-size:18px;font-weight:bold;text-align:right">${esc(d.totalLabel)} · ${money(d.total)}</p><p style="font-size:13px;color:#526479;line-height:1.5">${esc(d.note)}</p></td></tr>
<tr><td style="padding:18px 24px;border-top:1px solid #e5eaf0;background:#f8fafc;text-align:center"><div style="font-size:12px;color:#526479">Powered by</div><div style="font-family:Georgia,serif;font-weight:bold;font-size:24px;color:#193a5b">Zentara <span lang="ne" style="font-family:Arial,sans-serif;color:#c8102e">शिक्षा</span></div><div style="font-size:12px;color:#526479">Zentara Shikshya · A product of Zentara Labs Pvt Ltd</div><div style="margin-top:5px;font-size:12px"><a href="${esc(d.brand.website)}" style="color:#0f766e">${esc(d.brand.website.replace("https://",""))}</a>${d.brand.phone ? " · " + esc(d.brand.phone) : ""}</div></td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}
