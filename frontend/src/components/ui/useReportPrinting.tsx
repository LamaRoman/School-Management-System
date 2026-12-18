import { useEffect, useRef, useState } from "react";
import { printLocally, ReportRequestError } from "@/lib/localReportPrint";
import { openReportCardPdf } from "@/lib/reportCardPdf";
import ReportProgress, { type BatchProgress, type ReportBatch } from "./ReportProgress";
import toast from "react-hot-toast";

export function useReportPrinting() {
  const [job, setJob] = useState<BatchProgress | null>(null);
  const [server, setServer] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [progress, setProgress] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function printReport(path: string, action: "print" | "download", batch?: ReportBatch) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const confirm = batch ? () => new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      const proceed = () => {
        signal.removeEventListener("abort", abort);
        resolve();
      };
      setJob(current => current && { ...current, proceed });
    }) : undefined;
    try {
      if (!server && !window.matchMedia("(pointer: coarse)").matches) {
        if (batch) setJob({ ...batch, server: false, done: 0, total: 0 });
        setPreparing(true);
        setProgress("Loading report cards…");
        try {
          await printLocally(path, signal, (done, total) => {
            if (batch) setJob(current => current && { ...current, done, total });
            else setProgress("Preparing report card…");
          }, confirm);
          return;
        } catch (error) {
          if (controller.signal.aborted) return;
          if (error instanceof ReportRequestError) throw error;
          toast("Local printing failed. Trying the server PDF.");
        } finally {
          setPreparing(false);
        }
      }
      if (batch) setJob({ ...batch, server: true, done: 0, total: 0 });
      setProgress("Generating server PDF…");
      await openReportCardPdf(path, action, signal, confirm);
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      setJob(null);
      active.current = null;
      setProgress("");
    }
  }

  const printOptions = (
    <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-gray-600">
      <label className="flex items-center gap-2 [@media(pointer:coarse)]:hidden">
        <input type="checkbox" checked={server} disabled={!!progress} onChange={e => setServer(e.target.checked)} />
        Use server PDF
      </label>
      {!server && <span className="[@media(pointer:coarse)]:hidden">Choose Save as PDF in the print dialog. Use 100% scale and turn off headers and footers.</span>}
      {job ? <ReportProgress job={job} cancel={() => active.current?.abort()} /> : <span role="status">{progress}</span>}
      {!job && preparing && <button className="btn-ghost text-xs [@media(pointer:coarse)]:hidden" onClick={() => active.current?.abort()}>Cancel</button>}
    </div>
  );
  return { printReport, printOptions };
}
