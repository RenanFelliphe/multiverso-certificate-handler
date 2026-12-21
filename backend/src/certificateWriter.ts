// certificateWriter.ts
// Step 2 — File name resolution (with duplicate numbering) and generic
// page writing.
//
// Two pieces reused by `separate` (Step 3, both the plain and signed
// modes):
//   - `resolveFileNames`: turns the array from `readCertificates`
//     (Step 1) into a parallel array with `outputPath` already resolved,
//     numbering (name, course) duplicates instead of overwriting or
//     failing validation.
//   - `savePages`: generic writing function, using pdf-lib's
//     `PDFDocument.copyPages` — receives a list of page indices (allows
//     both `[certificateIndex]` and
//     `[certificateIndex, protocolIndex, qrCodeIndex]`) and writes them
//     to a new PDF.

import fs from 'fs';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import { sanitizeFilename, ensureDir } from './utils';
import type { CertificateEntry, ResolvedCertificateEntry } from './types';

interface GroupItem {
  pos: number;
  sanitizedName: string;
  sanitizedCourse: string;
}

/**
 * Groups certificates by sanitized (name, course) pair, preserving page
 * order (`cert.index`) within each group — even if the input array isn't
 * strictly ordered by page.
 *
 * Certificates with `extractionFailed: true` (or missing name/course)
 * aren't grouped: there's no way to sanitize a null name/course, so the
 * resolved path for those pages stays `null` — it's up to Step 5 to
 * decide how to warn and skip, without producing an
 * `undefined-undefined.pdf` file.
 */
function groupByNameCourse(certificates: CertificateEntry[]): Map<string, GroupItem[]> {
  const groups = new Map<string, GroupItem[]>();

  const orderedByIndex = certificates
    .map((cert, pos) => ({ cert, pos }))
    .filter(({ cert }) => !cert.extractionFailed && cert.name && cert.course)
    .sort((a, b) => a.cert.index - b.cert.index);

  for (const { cert, pos } of orderedByIndex) {
    const sanitizedName = sanitizeFilename(cert.name as string);
    const sanitizedCourse = sanitizeFilename(cert.course as string);
    // Separator unlikely to collide with real names/courses, to avoid
    // "A" + "B-C" and "A-B" + "C" landing on the same key.
    const key = `${sanitizedName}\u0000${sanitizedCourse}`;

    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key)!.push({ pos, sanitizedName, sanitizedCourse });
  }

  return groups;
}

/**
 * Receives the array `[{ index, name, course, extractionFailed }]` from
 * Step 1 (`readCertificates`) and returns a parallel array (same order,
 * same length), each item with `outputPath` added:
 *   - a group with a single certificate -> "{Name}-{Course}.pdf"
 *   - a group with more than one -> "{Name}-{Course}-1.pdf", "-2.pdf",
 *     ... in the order the pages appear in the source PDF.
 *   - certificates with `extractionFailed: true` -> `outputPath: null`.
 *
 * `outputPath` here is just the file name (no folder) — the destination
 * folder (`--output`) is a decision made by the command (Step 3/4), not
 * by this name-resolution function.
 */
export function resolveFileNames(certificates: CertificateEntry[]): ResolvedCertificateEntry[] {
  const groups = groupByNameCourse(certificates);

  const pathByPosition: (string | null)[] = new Array(certificates.length).fill(null);

  for (const group of groups.values()) {
    if (group.length === 1) {
      const { pos, sanitizedName, sanitizedCourse } = group[0];
      pathByPosition[pos] = `${sanitizedName}-${sanitizedCourse}.pdf`;
    } else {
      group.forEach((item, idx) => {
        pathByPosition[item.pos] = `${item.sanitizedName}-${item.sanitizedCourse}-${idx + 1}.pdf`;
      });
    }
  }

  return certificates.map((cert, pos) => ({
    ...cert,
    outputPath: pathByPosition[pos],
  }));
}

/**
 * Copies a set of pages (by 0-based index) from `sourcePdfPath` into a
 * new PDF at `outputPath`, creating the destination folder if needed.
 * Generic about the number/order of pages: used both by the plain
 * `separate` mode (one page, the certificate itself) and the signed mode
 * (certificate + protocol + QR Code).
 */
/**
 * Copies a set of pages (by 0-based index) from an already-loaded PDF into
 * a new PDF and returns its bytes. In-memory counterpart of `savePages`;
 * loading the source once and calling this per certificate avoids
 * re-parsing a large signed PDF for every page.
 */
export async function extractPages(sourcePdf: PDFDocument, pageIndices: number[]): Promise<Uint8Array> {
  if (!Array.isArray(pageIndices) || pageIndices.length === 0) {
    throw new Error('pageIndices must be a non-empty array');
  }
  const outputPdf = await PDFDocument.create();
  const copiedPages = await outputPdf.copyPages(sourcePdf, pageIndices);
  copiedPages.forEach((page) => outputPdf.addPage(page));
  return outputPdf.save();
}

/** Merges PDFs already in memory and returns the merged bytes. */
export async function mergeToBytes(pdfs: Uint8Array[]): Promise<Uint8Array> {
  if (!Array.isArray(pdfs) || pdfs.length === 0) {
    throw new Error('pdfs must be a non-empty array');
  }
  const outputPdf = await PDFDocument.create();
  for (const pdfBytes of pdfs) {
    const sourcePdf = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    const copiedPages = await outputPdf.copyPages(sourcePdf, sourcePdf.getPageIndices());
    copiedPages.forEach((page) => outputPdf.addPage(page));
  }
  return outputPdf.save();
}

export async function savePages(sourcePdfPath: string, pageIndices: number[], outputPath: string): Promise<string> {
  if (!fs.existsSync(sourcePdfPath)) {
    throw new Error(`file not found: ${sourcePdfPath}`);
  }
  if (!Array.isArray(pageIndices) || pageIndices.length === 0) {
    throw new Error('pageIndices must be a non-empty array');
  }

  const sourceBytes = fs.readFileSync(sourcePdfPath);
  const sourcePdf = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });

  const outputPdf = await PDFDocument.create();
  const copiedPages = await outputPdf.copyPages(sourcePdf, pageIndices);
  copiedPages.forEach((page) => outputPdf.addPage(page));

  ensureDir(path.dirname(outputPath));

  const outputBytes = await outputPdf.save();
  fs.writeFileSync(outputPath, outputBytes);

  return outputPath;
}

/**
 * Merges PDF files into a single file, preserving the given order and
 * every page of each source file.
 */
export async function mergePdfs(pdfPaths: string[], outputPath: string): Promise<string> {
  if (!Array.isArray(pdfPaths) || pdfPaths.length === 0) {
    throw new Error('pdfPaths must be a non-empty array');
  }

  const outputPdf = await PDFDocument.create();
  for (const pdfPath of pdfPaths) {
    if (!fs.existsSync(pdfPath)) {
      throw new Error(`file not found: ${pdfPath}`);
    }

    const sourcePdf = await PDFDocument.load(fs.readFileSync(pdfPath), {
      ignoreEncryption: true,
    });
    const pageIndices = sourcePdf.getPageIndices();
    const copiedPages = await outputPdf.copyPages(sourcePdf, pageIndices);
    copiedPages.forEach((page) => outputPdf.addPage(page));
  }

  ensureDir(path.dirname(outputPath));
  fs.writeFileSync(outputPath, await outputPdf.save());
  return outputPath;
}

/**
 * Merges PDFs already loaded in memory into a single file.
 */
export async function mergeBytes(pdfs: Uint8Array[], outputPath: string): Promise<string> {
  if (!Array.isArray(pdfs) || pdfs.length === 0) {
    throw new Error('pdfs must be a non-empty array');
  }

  const outputPdf = await PDFDocument.create();
  for (const pdfBytes of pdfs) {
    const sourcePdf = await PDFDocument.load(pdfBytes);
    const copiedPages = await outputPdf.copyPages(sourcePdf, sourcePdf.getPageIndices());
    copiedPages.forEach((page) => outputPdf.addPage(page));
  }

  ensureDir(path.dirname(outputPath));
  fs.writeFileSync(outputPath, await outputPdf.save());
  return outputPath;
}
