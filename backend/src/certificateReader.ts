// certificateReader.ts
// Step 1 — Reading and extracting name/course per page from a merged
// certificates PDF.
//
// Opens a PDF with multiple certificates (e.g. the file signed in bulk
// by the Certisign Signature Portal) and, for each page, extracts the
// student's name/course from the rendered text — using as reference the
// same text template (`config.paragraph.template`) that
// `certificateGenerator.ts` uses to draw the original certificate's
// paragraph. The extraction doesn't depend on the CSV's order or on
// sequential numbering: the text on each page is the source of truth
// for who that certificate belongs to.

import fs from 'fs';
import { PDFDocument } from 'pdf-lib';
import { PDFParse } from 'pdf-parse';
import { buildTemplateRegex, extractNameCourse, type Recognized } from '@certificados/page-planner';
import config from './config';
import type { CertificateEntry } from './types';

// The regex built from the paragraph template, and its use on a page's
// text, live in @certificados/page-planner: the split tool's preview (in
// the browser) recognizes names exactly like the API does.
export { buildTemplateRegex, extractNameCourse };
export type ExtractedNameCourse = Recognized;

/**
 * Reads a PDF with multiple certificates (one per page) and extracts
 * name/course from each, based on the text rendered on the page.
 *
 * Returns an array `[{ index, name, course, extractionFailed }]`, in the
 * same order as the PDF's pages. `index` is 0-based, directly compatible
 * with pdf-lib's `PDFDocument.copyPages` (used in Step 2 to write the
 * pages). Pages where extraction fails go into the array with `name`/
 * `course` as `null` and `extractionFailed: true`, for Step 5 to handle
 * without stopping the batch.
 */
export async function readCertificates(pdfPath: string): Promise<CertificateEntry[]> {
  if (!fs.existsSync(pdfPath)) {
    throw new Error(`file not found: ${pdfPath}`);
  }

  const stats = fs.statSync(pdfPath);
  if (!stats.isFile()) {
    throw new Error(`given path is not a file: ${pdfPath}`);
  }

  return readCertificatesFromBytes(fs.readFileSync(pdfPath), pdfPath);
}

/**
 * Same as `readCertificates`, for a PDF already in memory. `label` only
 * names the file in error messages.
 */
export async function readCertificatesFromBytes(
  bytes: Uint8Array,
  label = 'PDF enviado'
): Promise<CertificateEntry[]> {
  return entriesFromTexts(await readPageTexts(bytes, label));
}

/**
 * The text of every page of a PDF (index 0 = page 1). Used to recognize
 * who each page belongs to and to detect the Certisign block at the end.
 */
export async function readPageTexts(bytes: Uint8Array, label = 'PDF enviado'): Promise<string[]> {
  const pdfPath = label;

  // pdf-lib: source of truth for the total page count — the same lib
  // used to copy/write pages, keeping a single way of "counting pages" in
  // the project (instead of relying only on the total the text-extraction
  // library reports).
  //
  // pdf-lib's native error for a corrupted/renamed file (e.g. "Failed to
  // parse PDF document (line:2 col:0 offset=10): No PDF header found") is
  // technical; it's wrapped in a message that makes clear which file
  // failed, without masking the original cause.
  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch (err) {
    throw new Error(`o arquivo enviado não é um PDF válido (${pdfPath}): ${(err as Error).message}`);
  }
  const totalPages = pdfDoc.getPageCount();

  if (totalPages === 0) {
    throw new Error('o PDF não tem páginas');
  }

  // A copy goes to the parser: pdf.js may take ownership of (detach) the
  // buffer it receives, and callers may still need the original bytes.
  const parser = new PDFParse({ data: new Uint8Array(bytes) });
  let textPerPage: { num: number; text: string }[];
  try {
    const result = await parser.getText();
    textPerPage = result.pages;
  } catch (err) {
    throw new Error(`falha ao extrair o texto do PDF (${pdfPath}): ${(err as Error).message}`);
  } finally {
    await parser.destroy();
  }

  if (textPerPage.length !== totalPages) {
    throw new Error(
      `page count mismatch between pdf-lib (${totalPages}) and text ` +
        `extraction (${textPerPage.length}) — the file may be corrupted`
    );
  }

  const texts: string[] = new Array(totalPages).fill('');
  for (const page of textPerPage) texts[page.num - 1] = page.text ?? ''; // pdf-parse is 1-based
  return texts;
}

let templateRegex: RegExp | null = null;

/** Name and course written on a certificate page, or null (protocol, QR Code, other layout...). */
export function recognizeNameCourse(pageText: string): ExtractedNameCourse | null {
  templateRegex ??= buildTemplateRegex(config.paragraph.template);
  return extractNameCourse(pageText, templateRegex);
}

/**
 * One entry per page, in page order. `index` is 0-based, as pdf-lib's
 * `copyPages` expects. Pages where extraction fails get `name`/`course`
 * null and `extractionFailed: true`, so the batch isn't stopped.
 */
export function entriesFromTexts(texts: string[]): CertificateEntry[] {
  return texts.map((text, index): CertificateEntry => {
    const extracted = recognizeNameCourse(text);
    if (!extracted) {
      return { index, name: null, course: null, extractionFailed: true };
    }
    return { index, name: extracted.name, course: extracted.course, extractionFailed: false };
  });
}
