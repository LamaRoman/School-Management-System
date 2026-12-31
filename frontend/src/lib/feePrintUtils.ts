import { formatFeeAmount, sumFeeAmounts } from "./feeAmounts";
// Fee Print Utilities
// Uses @page CSS for paper control, percentage-based layouts, no fixed dimensions on content.
// Browser print dialog handles paper size selection.

function openPrintWindow(html: string) {
  const win = window.open("", "_blank");
  if (!win) {
    alert("Please allow popups to print.");
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.requestAnimationFrame(() => {
    // A dense or multilingual notice may exceed an A6 slip. Keep every line on paper.
    const cells = Array.from(win.document.querySelectorAll<HTMLElement>(".cell-inner"));
    if (cells.some(el => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) {
      const style = win.document.createElement("style");
      style.textContent = `
        @page { size: A4; margin: 12mm; }
        body, .page, .cell, .cell-inner { display: block !important; width: auto !important;
          height: auto !important; overflow: visible !important; border: none !important;
          padding: 0 !important; break-after: auto !important; break-inside: auto !important; }
        .cell:not(.empty) { break-before: page; }
        .page::before, .page::after, .empty, .cut-line, .cell-spacer { display: none !important; }
        tr { break-inside: avoid; }
        td { overflow-wrap: anywhere; }
      `;
      win.document.head.appendChild(style);
    }
    win.print();
  });
}

// ─── Shared styles ──────────────────────────────────────

const baseStyles = `
  *, *::before, *::after { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, 'Segoe UI', Roboto, sans-serif; color: #222; line-height: 1.4; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; word-wrap: break-word; }
  th, td { text-align: left; padding: 4px 6px; font-size: 11px; }
  th { border-bottom: 1.5px solid #333; color: #555; font-weight: 600; }
  td { border-bottom: 1px solid #ddd; }
  .billing-table { border-collapse: collapse; table-layout: fixed; }
  .billing-table th, .billing-table td { border-bottom: 1px solid #dce4e6; vertical-align: top; overflow-wrap: anywhere; }
  .billing-table td:last-child { font-variant-numeric: tabular-nums; }
  .billing-table thead th { background: #0f766e; color: #fff; border: none; }
  .billing-table tfoot td { border: none; padding: 7px 0 0; }
  .billing-table .billing-total { display: flex; justify-content: space-between; gap: 6px; margin-left: auto; width: 66%; padding: 5px 6px; background: #0f766e; color: white; font-weight: 700; }
  .text-right { text-align: right; }
  .text-center { text-align: center; }
  .bold { font-weight: 700; }
  .muted { color: #777; }
  .small { font-size: 9px; }
`;

// ─── Shared invoice slip builder ────────────────────────
// Single source of truth for the invoice slip HTML used in all 3 print modes.

interface PrintLine { category: string; amount: number; paidMonth?: string | null; carriedFromMonth?: string }
interface Header {
  brand?: { website: string; phone: string | null };
  school?: { phone?: string; address?: string; name?: string; nameNp?: string };
  student?: { name?: string; rollNo?: number | null; className?: string; section?: string };
}
export interface PrintableNotice extends Header {
  paymentNotice?: boolean; reference?: string; version?: number; yearBS?: string; month?: string; dueDate?: string | null;
  noticeDate?: string; archive?: string; totalArrears?: number; currentItems?: PrintLine[];
  items?: PrintLine[]; otherItems?: PrintLine[];
}
export interface PrintableReceipt extends Header {
  receiptNumber: string; externalReceipt?: string | null; printAllowed?: boolean; receivedFrom?: string | null;
  paymentDate: string; paymentMethod: string | null; feeTiming?: string; advanceMonths?: string[];
  items: PrintLine[]; totalAmount: number;
  corrections?: { category: string; paidMonth: string | null; amount: number; date: string | null }[];
}
function brandFooter(brand?: Header["brand"]) {
  return `<div style="text-align:center;font-size:8px;margin-top:5px;color:#555">Powered by <strong style="font-family:Georgia,serif;font-size:10px;color:#193a5b">Zentara <span lang="ne" style="color:#c8102e">शिक्षा</span></strong><br>${escapePrintText((brand?.website??"https://www.zentaralabs.com").replace("https://",""))}${(brand ? brand.phone : "+977 9761154213")?" · "+escapePrintText(brand ? brand.phone : "+977 9761154213"):""}</div>`;
}
function buildInvoiceSlipHtml(inv: PrintableNotice): string {
  const items = [
    ...(inv.totalArrears && inv.totalArrears > 0 ? [{ category: "Previous dues", amount: inv.totalArrears }] : []),
    ...(inv.currentItems ?? inv.items ?? []), ...(inv.otherItems ?? []),
  ];
  const school = inv.school || {};
  const student = inv.student || {};
  const phoneLine = school.phone ? ` • ${escapePrintText(school.phone)}` : "";

  const totalAmount = sumFeeAmounts(items, (item: { amount: number }) => item.amount || 0);
  const tableHtml = `<table class="billing-table" aria-label="Fee billing table">
    <colgroup><col style="width:49%"><col style="width:22%"><col style="width:29%"></colgroup>
    <thead><tr><th>Fee particulars</th><th>Month</th><th class="text-right">Amount (Rs)</th></tr></thead>
    <tbody>${items.length ? items.map((item: PrintLine) => `<tr><td>${escapePrintText(item.category)}${item.carriedFromMonth ? '<br><span class="muted">Carried forward</span>' : ""}</td><td>${escapePrintText(item.paidMonth || item.carriedFromMonth || "—")}</td><td class="text-right">${formatFeeAmount(item.amount)}</td></tr>`).join("") : '<tr><td colspan="3" class="text-center">All dues cleared for this month.</td></tr>'}</tbody>
    <tfoot><tr><td colspan="3"><div class="billing-total"><span>TOTAL DUE</span><span>Rs ${formatFeeAmount(totalAmount)}</span></div></td></tr></tfoot>
    </table>`;
  return `
    <div class="cell-header">
      <b>${escapePrintText(school.name || school.nameNp || "School")}</b>
      <span>${escapePrintText(school.address)}${phoneLine}</span>
    </div>
    <div class="cell-title">Monthly Fee Notice — ${escapePrintText(inv.month)} ${escapePrintText(inv.yearBS)}</div>
    ${inv.archive ? `<strong>${escapePrintText(inv.archive)} · For records only</strong>` : ""}
    <div class="cell-info">
      <div class="notice-student"><span>STUDENT DETAILS</span><b>${escapePrintText(student.name || "—")}</b><div>${escapePrintText(student.className)} · Section ${escapePrintText(student.section)}${student.rollNo == null ? "" : " · Roll " + escapePrintText(student.rollNo)}</div></div>
      <div class="notice-meta">
        ${inv.reference ? `<span>Ref. ${escapePrintText(inv.reference)} · v${escapePrintText(inv.version || 1)}</span>` : ""}
        ${inv.paymentNotice || inv.reference ? `<span>Issued (BS): <b>${escapePrintText(inv.noticeDate)}</b></span>` : "<b>Preview only</b>"}
        ${inv.dueDate ? `<span>Due (BS): <b>${escapePrintText(inv.dueDate)}</b></span>` : ""}
      </div>
    </div>
    ${tableHtml}
    <div class="cell-spacer"></div>
    <div class="cell-note">For payment information only. This is not a tax invoice or proof of payment.</div>
    ${brandFooter(inv.brand)}
  `;
}

// Shared styles for invoice slips (used by individual, compact, and bulk individual)
const invoiceSlipStyles = `
  .cell-header { text-align: center; border-bottom: 1.5px solid #333; padding-bottom: 5px; margin-bottom: 6px; }
  .cell-header b { display: block; font-size: 13px; }
  .cell-header span { font-size: 9px; color: #777; }
  .cell-title { text-align: center; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; margin: 4px 0 8px; }
  .cell-info { font-size: 10px; margin-bottom: 8px; line-height: 1.5; }
  .cell-info b { color: #222; }
  .notice-student { padding: 2px 0 4px; }
  .notice-student span { display: block; color: #0f766e; letter-spacing: .5px; font-size: 8px; font-weight: 600; }
  .notice-student b { display: block; font-size: 13px; color: #193a5b; overflow-wrap: anywhere; }
  .notice-student div { color: #334155; font-size: 9px; overflow-wrap: anywhere; }
  .notice-meta { display: flex; flex-wrap: wrap; gap: 2px 8px; color: #475569; font-size: 9px; margin-top: 4px; }
  th { font-size: 10px; padding: 3px 5px; }
  td { padding: 3px 5px; font-size: 10px; }
  .cell-spacer { flex: 1; }
  .cell-total { text-align: right; font-weight: 700; font-size: 13px; border-top: 1.5px solid #333; padding-top: 5px; }
  .cell-note { font-size: 8px; color: #888; margin-top: 4px; }
`;

// ─── RECEIPT ────────────────────────────────────────────

export function escapePrintText(value: unknown) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function buildReceiptHtml(receipt: PrintableReceipt): string | null {
  if (receipt.printAllowed === false) return null;
  const school = receipt.school || {};
  const student = receipt.student || {};
  const phoneLine = school.phone ? ` • ${escapePrintText(school.phone)}` : "";
  const corrections: { category: string; paidMonth: string | null; amount: number; date: string | null }[] = receipt.corrections ?? [];

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Receipt ${escapePrintText(receipt.receiptNumber)}</title>
<style>
  ${baseStyles}
  @page { size: auto; margin: 10mm; }
  body { max-width: 100%; padding: 12px; overflow-wrap: anywhere; }
  .billing-table thead th, .billing-table .billing-total { background: #e6f3f1; color: #173f3b; border: 1px solid #0f766e; }
  .billing-table .billing-total { width: min(100%, 280px); }
  .receipt ul { padding-left: 1.25em; }
  @media print {
    body { padding: 0; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    .billing-table tr, .signatures { break-inside: avoid; }
  }
  .receipt { max-width: 400px; margin: 0 auto; }
  .header { text-align: center; border-bottom: 2px solid #333; padding-bottom: 10px; margin-bottom: 12px; }
  .header h1 { font-size: 16px; margin-bottom: 2px; }
  .header h2 { font-size: 13px; font-weight: 400; color: #555; }
  .header p { font-size: 10px; color: #777; }
  .receipt-label { text-align: center; font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; margin: 10px 0; }
  .receipt-no { text-align: center; font-size: 11px; color: #555; margin-bottom: 10px; }
  .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 12px; font-size: 11px; margin-bottom: 12px; }
  .info-grid .label { color: #777; }
  .total-row td { border-top: 2px solid #333; border-bottom: none; font-weight: 700; font-size: 12px; }
  .signatures { display: flex; justify-content: space-between; margin-top: 40px; }
  .sig { text-align: center; font-size: 10px; }
  .sig-line { width: 100px; max-width: 100%; border-top: 1px solid #555; margin: 0 auto 3px; }
  .footer { text-align: center; margin-top: 16px; font-size: 9px; color: #999; }
</style></head><body>
<div class="receipt" lang="en">
  <div class="header">
    <h1>${escapePrintText(school.name || "School")}</h1>
    <h2>${escapePrintText(school.nameNp || "")}</h2>
    <p>${escapePrintText(school.address || "")}${phoneLine}</p>
  </div>
  <div class="receipt-label">${receipt.paymentMethod==="STUDENT_CREDIT"?"Student Credit Settlement":receipt.feeTiming === "ADVANCE" ? "Advance Fee Receipt" : "Fee Receipt"}</div>
  <div class="receipt-no">${escapePrintText(receipt.receiptNumber)}</div>
  <div class="info-grid">
    <div><span class="label">Student:</span> <b>${escapePrintText(student.name)}</b></div>
    <div><span class="label">Class:</span> <b>${escapePrintText(student.className)} — ${escapePrintText(student.section)}</b></div>
    <div><span class="label">Roll:</span> <b>${escapePrintText(student.rollNo || "—")}</b></div>
    <div><span class="label">Date:</span> <b>${escapePrintText(receipt.paymentDate)}</b></div>
    <div><span class="label">Method:</span> <b>${escapePrintText(receipt.paymentMethod==="STUDENT_CREDIT"?"Refund credit applied (noncash)":receipt.paymentMethod || "Cash")}</b></div>
    ${receipt.receivedFrom ? `<div><span class="label">Received from:</span> <b>${escapePrintText(receipt.receivedFrom)}</b></div>` : ""}
  </div>
  <table class="billing-table" aria-label="Fee billing table">
    <colgroup><col style="width:49%"><col style="width:22%"><col style="width:29%"></colgroup>
    <thead><tr><th>Fee particulars</th><th>Month</th><th class="text-right">Amount (Rs)</th></tr></thead>
    <tbody>${receipt.items.map((item: PrintLine) => `<tr><td>${escapePrintText(item.category)}</td><td>${escapePrintText(item.paidMonth || "—")}${item.paidMonth && receipt.advanceMonths?.includes(item.paidMonth) ? "<br>Advance" : ""}</td><td class="text-right">${formatFeeAmount(item.amount)}</td></tr>`).join("")}</tbody>
    <tfoot><tr><td colspan="3"><div class="billing-total"><span>${receipt.paymentMethod==="STUDENT_CREDIT"?"TOTAL CREDIT APPLIED":"TOTAL RECEIVED"}</span><span>Rs ${formatFeeAmount(receipt.totalAmount)}</span></div></td></tr></tfoot>
  </table>
  ${corrections.length ? `<p><strong>${corrections.length === receipt.items.length ? "Voided receipt" : "Partially corrected receipt"}</strong></p>
  <ul>${corrections.map(entry => `<li>${escapePrintText(entry.category)}${entry.paidMonth ? ` (${escapePrintText(entry.paidMonth)})` : ""} · Rs ${formatFeeAmount(entry.amount)} reversed${entry.date ? ` on ${escapePrintText(entry.date)}` : ""}</li>`).join("")}</ul><p class="text-right bold">Net recorded: Rs ${formatFeeAmount((Math.round(receipt.totalAmount*100)-corrections.reduce((sum,entry)=>sum+Math.round(entry.amount*100),0))/100)}</p>` : ""}
  <div class="signatures">
    <div class="sig"><div class="sig-line"></div>${receipt.paymentMethod==="STUDENT_CREDIT"?"Recorded By":"Received By"}</div>
    <div class="sig"><div class="sig-line"></div>Accountant</div>
  </div>
  <div class="footer">Computer generated receipt</div>
  ${brandFooter(receipt.brand)}
</div>
</body></html>`;

}

// ─── INDIVIDUAL INVOICE ─────────────────────────────────

export function printInvoice(invoice: PrintableNotice) {
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Monthly Fee Notice — ${escapePrintText(invoice.student?.name)}</title>
<style>
  ${baseStyles}
  @page { size: auto; margin: 0; }
  body { margin: 0; width: 100vw; height: 100vh; overflow: hidden; }
  .cell {
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    padding: 4mm;
  }
  .cell-inner {
    border: 1.5px solid #333;
    border-radius: 3px;
    padding: 8px 10px;
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  ${invoiceSlipStyles}
</style></head><body>
<div class="cell">
  <div class="cell-inner">
    ${buildInvoiceSlipHtml(invoice)}
  </div>
</div>
</body></html>`;

  openPrintWindow(html);
}

// ─── BULK INVOICES ──────────────────────────────────────

export function printBulkInvoices(invoices: PrintableNotice[], mode: "compact" | "individual" = "compact") {
  if (mode === "compact") {
    printBulkCompact(invoices);
  } else {
    printBulkIndividual(invoices);
  }
}

// 4 A6 invoices per A4 page with dashed cut lines
function printBulkCompact(invoices: PrintableNotice[]) {
  const slips = invoices.map(
    (inv) => `<div class="cell"><div class="cell-inner">${buildInvoiceSlipHtml(inv)}</div></div>`
  );

  // Group 4 per page (2×2 = 4 A6 on 1 A4)
  const pages: string[] = [];
  for (let i = 0; i < slips.length; i += 4) {
    const group = slips.slice(i, i + 4);
    while (group.length < 4) group.push('<div class="cell empty"><div class="cell-inner"></div></div>');
    pages.push(`<div class="page">${group.join("")}</div>`);
  }

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Monthly Fee Notices — A6 Slips</title>
<style>
  ${baseStyles}
  @page { size: A4 portrait; margin: 0; }
  body { margin: 0; }
  .page {
    width: 210mm;
    height: 297mm;
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-template-rows: 1fr 1fr;
    page-break-after: always;
    position: relative;
  }
  .page:last-child { page-break-after: auto; }
  /* Dashed cut lines */
  .page::before {
    content: '';
    position: absolute;
    top: 50%;
    left: 0;
    right: 0;
    border-top: 1px dashed #aaa;
  }
  .page::after {
    content: '';
    position: absolute;
    left: 50%;
    top: 0;
    bottom: 0;
    border-left: 1px dashed #aaa;
  }
  .cell {
    width: 105mm;
    height: 148.5mm;
    overflow: hidden;
    padding: 4mm;
  }
  .cell.empty {}
  .cell-inner {
    border: 1.5px solid #333;
    border-radius: 3px;
    padding: 8px 10px;
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  ${invoiceSlipStyles}
</style></head><body>${pages.join("")}</body></html>`;

  openPrintWindow(html);
}

// One A6 invoice per page — same .cell + .cell-inner structure as compact
function printBulkIndividual(invoices: PrintableNotice[]) {
  const pages = invoices
    .map(
      (inv) => `<div class="page"><div class="cell"><div class="cell-inner">${buildInvoiceSlipHtml(inv)}</div></div></div>`
    )
    .join("");

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Monthly Fee Notices</title>
<style>
  ${baseStyles}
  @page { size: auto; margin: 0; }
  body { margin: 0; }
  .page { page-break-after: always; padding: 0; width: 100vw; height: 100vh; overflow: hidden; }
  .page:last-child { page-break-after: auto; }
  .cell {
    width: 100%;
    height: 100%;
    overflow: hidden;
    padding: 4mm;
  }
  .cell-inner {
    border: 1.5px solid #333;
    border-radius: 3px;
    padding: 8px 10px;
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  ${invoiceSlipStyles}
</style></head><body>${pages}</body></html>`;

  openPrintWindow(html);
}
