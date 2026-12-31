"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Printer } from "lucide-react";
import { buildReceiptHtml, type PrintableReceipt } from "@/lib/feePrintUtils";

// The on-screen document is the exact document sent to the browser printer.
// No popups or secondary print document; scripts and navigation are prohibited.
function ReceiptFrame({ html, number, actions }: { html: string; number: string; actions?: ReactNode }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => observer.current?.disconnect(), []);

  function onLoad() {
    observer.current?.disconnect();
    const element = frame.current;
    const document = element?.contentDocument;
    const paper = document?.querySelector<HTMLElement>(".receipt");
    if (!element || !paper) {
      setReady(false);
      setError("Unable to load the receipt preview.");
      return;
    }
    const resize = () => { element.style.height = `${Math.ceil(paper.getBoundingClientRect().height) + 26}px`; };
    resize();
    observer.current = new ResizeObserver(resize);
    observer.current.observe(paper);
    setError("");
    setReady(true);
  }

  function print() {
    if (!ready || !frame.current?.contentWindow) return;
    try {
      frame.current.contentWindow.focus();
      frame.current.contentWindow.print();
    } catch {
      setError("Could not open the print dialog. Please try again.");
    }
  }

  return <div className="mx-auto mt-4 max-w-[440px] space-y-3">
    <div className="flex flex-wrap items-center justify-end gap-2">
      <button type="button" disabled={!ready} className="btn-primary text-sm" onClick={print}><Printer size={16} /> Print Receipt</button>
      {actions}
    </div>
    {!ready && !error && <p role="status" className="text-sm text-slate-600">Loading receipt preview…</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <iframe ref={frame} title={`Receipt preview ${number}`} sandbox="allow-same-origin allow-modals" srcDoc={html}
      onLoad={onLoad} className="block w-full rounded-lg border border-slate-200 bg-white" style={{ height: 380 }} />
  </div>;
}

export function ReceiptDocument({ receipt, actions }: { receipt: PrintableReceipt; actions?: ReactNode }) {
  const html = buildReceiptHtml(receipt);
  if (!html) return null;
  // A changed receipt or correction remounts the frame, disabling Print until
  // the updated document loads. Never print a stale document from another row.
  return <ReceiptFrame key={html} html={html} number={receipt.receiptNumber} actions={actions} />;
}
