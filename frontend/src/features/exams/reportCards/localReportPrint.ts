import { api } from "@/lib/api";

type PrintData = { html: string; paperSize: "A4" | "A5" };

// Android Chrome can emit afterprint while its native print dialog still needs
// to re-render the document for paper-size or orientation changes. Hold at most
// one sandboxed document until the next print, screen exit or document unload.
let retainedAndroidPrint: (() => void) | undefined;
export function releaseRetainedPrintFrame() { retainedAndroidPrint?.(); }

// Use the same print engine as the browser's Save as PDF. Keep the report
// isolated from app CSS and disable scripts even for school-supplied content.
export async function printLocally(path: string, signal: AbortSignal, progress: (done: number, total: number) => void, confirm?: () => Promise<void>) {
  releaseRetainedPrintFrame();
  const response = await api.fetchRaw(path, { signal });
  if (!response.ok) throw new Error("Report unavailable");
  const { html, paperSize }: PrintData = (await response.json()).data;
  const start = html.indexOf("<body>");
  const end = html.lastIndexOf("</body>");
  if (start < 0 || end <= start || !["A4", "A5"].includes(paperSize)) throw new Error("Invalid report");

  const cards = html.slice(start + 6, end).split("<!--report-card-break-->");
  progress(0, cards.length);
  // Chrome rounds the 210mm page edge to 795 CSS pixels. Using
  // 210mm in @page instead shifts centered text by half a pixel.
  const size = paperSize === "A5" ? "148mm 795px" : "795px 297mm";
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;border:0;width:" + size.split(" ")[0];
  const android = /Android/i.test(window.navigator.userAgent);
  const remove = () => {
    frame.remove();
    window.removeEventListener("pagehide", remove);
    if (retainedAndroidPrint === remove) retainedAndroidPrint = undefined;
  };
  signal.throwIfAborted();
  let cancel!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  let timeout: number | undefined;
  const expired = new Promise<never>((_, reject) => {
    timeout = window.setTimeout(() => reject(new Error("Print preparation timed out")), 30000);
  });
  try {
    const loaded = new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve();
      frame.onerror = () => reject(new Error("Print frame failed"));
    });
    frame.srcdoc = html.slice(0, start).replace("</head>", `<style>@page { size: ${size}; }</style></head>`) + "<body></body></html>";
    document.body.appendChild(frame);
    await Promise.race([loaded, cancelled, expired]);
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win?.print) throw new Error("Printing unavailable");

    // Parse and lay out small slices. Yield to input and paint between slices,
    // including on slower machines where one card can exhaust the time budget.
    let i = 0;
    while (i < cards.length) {
      signal.throwIfAborted();
      const deadline = performance.now() + 8;
      const limit = Math.min(i + 5, cards.length);
      do {
        doc.body.insertAdjacentHTML("beforeend", cards[i++]);
        void doc.body.offsetHeight;
      } while (i < limit && performance.now() < deadline);
      progress(i, cards.length);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    const ready = Promise.all([doc.fonts.ready, ...Array.from(doc.images, image => image.decode())]);
    await Promise.race([ready, cancelled, expired]);
    signal.throwIfAborted();
    clearTimeout(timeout);
    if (confirm) await confirm();
    signal.throwIfAborted();
    if (android) {
      retainedAndroidPrint = remove;
      window.addEventListener("pagehide", remove, { once: true });
      win.print();
    } else {
      win.addEventListener("afterprint", () => setTimeout(remove, 0), { once: true });
      win.print();
      // Some desktop browsers omit afterprint on cancellation.
      setTimeout(remove, 120000);
    }
  } catch (error) {
    remove();
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}
