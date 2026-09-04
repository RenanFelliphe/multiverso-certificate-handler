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
import config from './config';
import type { CertificateEntry } from './types';

/** Escapes regex special characters in a literal chunk of text. */
function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds, from the paragraph text template (`config.paragraph.template`
 * — the same one `certificateGenerator.ts` uses to assemble the
 * certificate, see `buildSpans`), a regex with named capture groups
 * `name`, `course` and `hours` in place of the placeholders `{name}`,
 * `{course}`, `{hours}`.
 *
 * Every literal chunk of the template has its spaces replaced with
 * `\s+`: text extraction from a PDF inserts line breaks at the points
 * where the page was rendered (which aren't necessarily the same wrap
 * points used at generation time), so the regex needs to match
 * regardless of where the text was wrapped into lines. If the
 * certificate text changes in `config.js` in the future, the extraction
 * follows automatically — there's no second regex maintained separately.
 */
export function buildTemplateRegex(templateStr: string): RegExp {
  const partsWithPlaceholders = templateStr.split(/(\{name\}|\{course\}|\{hours\})/g);

  let regexStr = '';
  for (const part of partsWithPlaceholders) {
    const placeholder = part.match(/^\{(name|course|hours)\}$/);
    if (placeholder) {
      // Lazy capture: stops at the first point where the rest of the
      // template (the next literal chunk) matches again.
      regexStr += `(?<${placeholder[1]}>[\\s\\S]+?)`;
    } else if (part) {
      regexStr += escapeRegex(part).replace(/\s+/g, '\\s+');
    }
  }

  return new RegExp(regexStr);
}

interface ExtractedNameCourse {
  name: string;
  course: string;
}

/**
 * Applies the template regex to a page's text and returns
 * `{ name, course }` (with internal spaces/line breaks normalized to a
 * single space) or `null` if the page's text doesn't match the expected
 * pattern (e.g. a protocol/QR Code page, a blank page, an off-template
 * certificate).
 */
export function extractNameCourse(pageText: string | null | undefined, templateRegex: RegExp): ExtractedNameCourse | null {
  const match = templateRegex.exec(pageText || '');
  if (!match || !match.groups) {
    return null;
  }

  const normalize = (value: unknown): string => String(value || '').replace(/\s+/g, ' ').trim();

  const name = normalize(match.groups.name);
  const course = normalize(match.groups.course);

  if (name === '' || course === '') {
    return null;
  }

  return { name, course };
}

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

  const bytes = fs.readFileSync(pdfPath);

  // pdf-lib: source of truth for the total page count — the same lib
  // Step 2 uses to copy/write pages, keeping a single way of "counting
  // pages" in the project (instead of relying only on the total the
  // text-extraction library reports).
  //
  // Step 5: pdf-lib's native error for a corrupted/renamed file (e.g.
  // "Failed to parse PDF document (line:2 col:0 offset=10): No PDF
  // header found") is technical and not very actionable for whoever is
  // running the command. It's wrapped here in a message that makes clear
  // which file failed and that the problem is the PDF itself being
  // invalid — without masking the original cause, which stays attached
  // to the message.
  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch (err) {
    throw new Error(`input file is not a valid PDF (${pdfPath}): ${(err as Error).message}`);
  }
  const totalPages = pdfDoc.getPageCount();

  if (totalPages === 0) {
    throw new Error('PDF has no pages');
  }

  const templateRegex = buildTemplateRegex(config.paragraph.template);

  const parser = new PDFParse({ data: bytes });
  let textPerPage: { num: number; text: string }[];
  try {
    const result = await parser.getText();
    textPerPage = result.pages;
  } catch (err) {
    throw new Error(`failed to extract text from the PDF (${pdfPath}): ${(err as Error).message}`);
  } finally {
    await parser.destroy();
  }

  if (textPerPage.length !== totalPages) {
    throw new Error(
      `page count mismatch between pdf-lib (${totalPages}) and text ` +
        `extraction (${textPerPage.length}) — the file may be corrupted`
    );
  }

  return textPerPage.map((page): CertificateEntry => {
    const index = page.num - 1; // pdf-parse is 1-based; align with pdf-lib (0-based)
    const extracted = extractNameCourse(page.text, templateRegex);

    if (!extracted) {
      return { index, name: null, course: null, extractionFailed: true };
    }

    return { index, name: extracted.name, course: extracted.course, extractionFailed: false };
  });
}
