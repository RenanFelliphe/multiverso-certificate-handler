// PDF reading in the browser (pdf.js): page thumbnails and page text, read
// from the local file without waiting for an upload. pdf.js is imported on
// demand — it needs browser APIs and is only used by the PDF tools.

import type { PDFDocumentProxy } from "pdfjs-dist";

export type PdfDoc = PDFDocumentProxy;

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;

function pdfjs() {
  pdfjsPromise ??= import("pdfjs-dist").then((lib) => {
    // Copied to public/ by scripts/copy-pdf-worker.mjs (dev and build).
    lib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    return lib;
  });
  return pdfjsPromise;
}

/**
 * Opens a PDF. Certisign files are encrypted with an empty user password,
 * which pdf.js opens without asking.
 */
export async function openPdf(file: File): Promise<PdfDoc> {
  const lib = await pdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  try {
    return await lib.getDocument({ data }).promise;
  } catch (err) {
    const name = (err as Error)?.name;
    if (name === "PasswordException") throw new Error("Este PDF é protegido por senha.");
    throw new Error("Não foi possível ler o PDF: o arquivo parece corrompido ou não é um PDF.");
  }
}

/** Text of every page (index 0 = page 1), for detections and name recognition. */
export async function readPageTexts(doc: PdfDoc, onProgress?: (done: number) => void): Promise<string[]> {
  const texts: string[] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    let text = "";
    for (const item of content.items) {
      if ("str" in item) text += item.str + (item.hasEOL ? "\n" : " ");
    }
    texts.push(text);
    page.cleanup();
    onProgress?.(n);
  }
  return texts;
}

/**
 * Draws a page into `canvas`, `cssWidth` pixels wide (low resolution:
 * these are thumbnails). Resolves when done; rejects if cancelled.
 */
export async function renderThumbnail(doc: PdfDoc, pageNumber: number, canvas: HTMLCanvasElement, cssWidth: number) {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const viewport = page.getViewport({ scale: (cssWidth / base.width) * ratio });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${Math.floor(viewport.height / ratio)}px`;
  await page.render({ canvas, viewport }).promise;
  page.cleanup();
}

/** Releases a document opened with `openPdf` (memory and worker resources). */
export function closePdf(doc: PdfDoc | null | undefined) {
  doc?.loadingTask.destroy().catch(() => {});
}
