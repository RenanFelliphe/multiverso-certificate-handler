// legacy/certificateGenerator.ts
// The generator used until M6, kept ONLY as the reference of the visual
// regression test (templates/regression.test.ts): the default template
// must print the same certificate. Nothing else imports it.
//
//
// Loads the PDF template, embeds the fonts (Montserrat regular/bold) with
// fontkit, builds the certificate paragraph from the text template in
// config.js (with {name}/{course}/{hours} in bold), word-wraps it within
// the configured max width, and draws the paragraph + date line +
// signature block on top of the template.

import fs from 'fs';
import { PDFDocument, PDFFont, PDFPage, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import config from '../config';
import type { RgbColor, Student } from '../types';

interface Span {
  text: string;
  bold: boolean;
}

interface Token {
  text: string;
  bold: boolean;
}

interface MeasuredToken extends Token {
  width: number;
}

interface DrawableToken extends MeasuredToken {
  font: PDFFont;
}

interface DrawBlockOptions {
  x: number;
  y: number;
  fontSize: number;
  lineHeight: number;
  color: RgbColor;
  align: 'left' | 'center';
  maxWidth: number;
}

interface DrawRichLinesOptions extends DrawBlockOptions {
  spaceWidth: number;
}

/**
 * Splits the text template (with {name}, {course}, {hours}) into a list
 * of "spans": chunks of text with a `bold` flag indicating whether that
 * chunk should be drawn bold (the substituted values) or regular weight
 * (the rest of the sentence).
 */
export function buildSpans(templateStr: string, student: Student): Span[] {
  const values: Record<string, string> = {
    name: student.name,
    course: student.course,
    hours: String(student.hours),
  };
  const regex = /\{(name|course|hours)\}/g;

  const spans: Span[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(templateStr)) !== null) {
    if (match.index > lastIndex) {
      spans.push({ text: templateStr.slice(lastIndex, match.index), bold: false });
    }
    const key = match[1];
    if (!(key in values) || values[key] === undefined || values[key] === '') {
      throw new Error(`placeholder {${key}} has no matching value for this student`);
    }
    spans.push({ text: values[key], bold: true });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < templateStr.length) {
    spans.push({ text: templateStr.slice(lastIndex), bold: false });
  }

  return spans;
}

/**
 * Flattens the list of spans into a list of "words" (tokens), each
 * carrying whether it belongs to a bold chunk. Spaces within a single
 * span become separators between tokens; the boundary between two spans
 * (e.g. "...that " + "John" in bold) doesn't introduce extra spacing
 * beyond what's already in the text.
 */
export function tokenizeWords(spans: Span[]): Token[] {
  const tokens: Token[] = [];
  for (const span of spans) {
    const words = span.text.split(' ').filter((w) => w !== '');
    for (const word of words) {
      tokens.push({ text: word, bold: span.bold });
    }
  }
  return tokens;
}

/**
 * Breaks a list of tokens (words with a bold flag) into lines, respecting
 * `maxWidth`. Measures each word in the correct font (regular or bold)
 * at the given size. Returns an array of lines, each line being an array
 * of tokens.
 */
export function wrapIntoLines(
  tokens: Token[],
  regularFont: PDFFont,
  boldFont: PDFFont,
  fontSize: number,
  maxWidth: number
): { lines: MeasuredToken[][]; spaceWidth: number } {
  const spaceWidth = regularFont.widthOfTextAtSize(' ', fontSize);
  const lines: MeasuredToken[][] = [];
  let currentLine: MeasuredToken[] = [];
  let currentWidth = 0;

  for (const token of tokens) {
    const font = token.bold ? boldFont : regularFont;
    const wordWidth = font.widthOfTextAtSize(token.text, fontSize);

    if (currentLine.length === 0) {
      currentLine.push({ ...token, width: wordWidth });
      currentWidth = wordWidth;
      continue;
    }

    const widthWithWord = currentWidth + spaceWidth + wordWidth;
    if (widthWithWord <= maxWidth) {
      currentLine.push({ ...token, width: wordWidth });
      currentWidth = widthWithWord;
    } else {
      lines.push(currentLine);
      currentLine = [{ ...token, width: wordWidth }];
      currentWidth = wordWidth;
    }
  }
  if (currentLine.length > 0) {
    lines.push(currentLine);
  }

  return { lines, spaceWidth };
}

/**
 * Draws the lines (rich text, with bold chunks) on the page, starting at
 * (x, y) — y is the top of the block (baseline of the first line) —
 * moving down `lineHeight` per line.
 */
function drawRichLines(page: PDFPage, lines: DrawableToken[][], options: DrawRichLinesOptions): void {
  const { x, y, fontSize, lineHeight, color, align, maxWidth, spaceWidth } = options;
  const rgbColor = rgb(color.r, color.g, color.b);

  lines.forEach((line, i) => {
    const lineWidth =
      line.reduce((sum, t) => sum + t.width, 0) + spaceWidth * (line.length - 1);

    let cursorX = x;
    if (align === 'center') {
      cursorX = x + Math.max(0, (maxWidth - lineWidth) / 2);
    }

    const lineY = y - i * lineHeight;

    line.forEach((token) => {
      page.drawText(token.text, {
        x: cursorX,
        y: lineY,
        size: fontSize,
        font: token.font,
        color: rgbColor,
      });
      cursorX += token.width + spaceWidth;
    });
  });
}

/**
 * Wraps a plain text (no bold chunks) into lines within `maxWidth`, using
 * a single font. Returns an array of strings.
 */
export function wrapPlainText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const words = text.split(' ').filter((w) => w !== '');
  const spaceWidth = font.widthOfTextAtSize(' ', fontSize);

  const lines: string[] = [];
  let currentLine: string[] = [];
  let currentWidth = 0;

  for (const word of words) {
    const wordWidth = font.widthOfTextAtSize(word, fontSize);
    if (currentLine.length === 0) {
      currentLine.push(word);
      currentWidth = wordWidth;
      continue;
    }
    const widthWithWord = currentWidth + spaceWidth + wordWidth;
    if (widthWithWord <= maxWidth) {
      currentLine.push(word);
      currentWidth = widthWithWord;
    } else {
      lines.push(currentLine.join(' '));
      currentLine = [word];
      currentWidth = wordWidth;
    }
  }
  if (currentLine.length > 0) {
    lines.push(currentLine.join(' '));
  }

  return lines;
}

/**
 * Draws plain text (a single font/weight) already wrapped into lines,
 * starting at (x, y) moving down lineHeight per line. Supports
 * align 'left' or 'center' within maxWidth.
 */
function drawPlainLines(page: PDFPage, lines: string[], font: PDFFont, options: DrawBlockOptions): void {
  const { x, y, fontSize, lineHeight, color, align, maxWidth } = options;
  const rgbColor = rgb(color.r, color.g, color.b);
  lines.forEach((line, i) => {
    let lineX = x;
    if (align === 'center') {
      const width = font.widthOfTextAtSize(line, fontSize);
      lineX = x + Math.max(0, (maxWidth - width) / 2);
    }
    page.drawText(line, {
      x: lineX,
      y: y - i * lineHeight,
      size: fontSize,
      font,
      color: rgbColor,
    });
  });
}

interface CertificateAssets {
  template: Buffer;
  regular: Buffer;
  bold: Buffer;
}

let cachedAssets: CertificateAssets | null = null;

/** Reads the template and font files once and keeps their bytes in memory. */
function loadAssets(): CertificateAssets {
  if (!cachedAssets) {
    cachedAssets = {
      template: fs.readFileSync(config.paths.template),
      regular: fs.readFileSync(config.paths.fonts.regular),
      bold: fs.readFileSync(config.paths.fonts.bold),
    };
  }
  return cachedAssets;
}

function assertParagraphFits(lineCount: number): void {
  const { maxLines } = config.paragraph;
  if (maxLines && lineCount > maxLines) {
    throw new Error(
      `o parágrafo do certificado ficou com ${lineCount} linhas ` +
        `(máximo ${maxLines}) — nome/curso longo demais para a área ` +
        `reservada; revise manualmente ou ajuste config.ts`
    );
  }
}

let measuringFonts: Promise<{ regular: PDFFont; bold: PDFFont }> | null = null;

/**
 * Checks, without drawing a PDF, whether the student's paragraph fits the
 * reserved area. Throws the same error `generateCertificate` would. Used
 * to flag problems right after the CSV is read, before generating.
 */
export async function validateStudentLayout(student: Student): Promise<void> {
  if (!measuringFonts) {
    measuringFonts = (async () => {
      const assets = loadAssets();
      const doc = await PDFDocument.create();
      doc.registerFontkit(fontkit);
      return {
        regular: await doc.embedFont(assets.regular, { subset: true }),
        bold: await doc.embedFont(assets.bold, { subset: true }),
      };
    })();
  }
  const fonts = await measuringFonts;
  const cfg = config.paragraph;
  const tokens = tokenizeWords(buildSpans(cfg.template, student));
  const { lines } = wrapIntoLines(tokens, fonts.regular, fonts.bold, cfg.fontSize, cfg.maxWidth);
  assertParagraphFits(lines.length);
}

/**
 * Generates a student's certificate PDF and returns the bytes ready to
 * save to disk. Throws an error (with a descriptive message) if
 * something fails — it's up to the caller to decide how to handle it
 * (see generate.js, Step 4/5).
 */
export async function generateCertificate(student: Student): Promise<Uint8Array> {
  // The template is re-parsed on every call to guarantee a "clean" page
  // per student (no leftover text from a previous student); only the raw
  // file bytes are cached.
  const assets = loadAssets();
  const pdfDoc = await PDFDocument.load(assets.template);
  pdfDoc.registerFontkit(fontkit);

  const regularFont = await pdfDoc.embedFont(assets.regular, { subset: true });
  const boldFont = await pdfDoc.embedFont(assets.bold, { subset: true });

  const pages = pdfDoc.getPages();
  if (pages.length === 0) {
    throw new Error('template PDF has no pages');
  }
  const page = pages[0];

  // --- Main paragraph (rich text: name/course/hours in bold) ---
  const paragraphCfg = config.paragraph;
  const spans = buildSpans(paragraphCfg.template, student);
  const tokens = tokenizeWords(spans);
  const { lines, spaceWidth } = wrapIntoLines(
    tokens,
    regularFont,
    boldFont,
    paragraphCfg.fontSize,
    paragraphCfg.maxWidth
  );
  // Attaches the right font to each token (done here, outside the wrap
  // function, to keep wrapIntoLines free of drawing details).
  const drawableLines: DrawableToken[][] = lines.map((line) =>
    line.map((token) => ({ ...token, font: token.bold ? boldFont : regularFont }))
  );

  // Safety check: overly long names/courses can produce more lines than
  // the reserved area fits, overlapping the date line. Instead of
  // drawing a PDF with overlapping text, this student fails with a
  // clear reason — it lands in the error summary for a quick manual
  // review, without blocking the rest of the batch.
  assertParagraphFits(lines.length);

  drawRichLines(page, drawableLines, {
    x: paragraphCfg.x,
    y: paragraphCfg.y,
    fontSize: paragraphCfg.fontSize,
    lineHeight: paragraphCfg.lineHeight,
    color: paragraphCfg.color,
    align: paragraphCfg.align,
    maxWidth: paragraphCfg.maxWidth,
    spaceWidth,
  });

  // --- "Cataguases, {date}" line ---
  const dateCfg = config.dateLine;
  const dateText = `Cataguases, ${student.completionDate}`;
  const dateLines = dateCfg.maxWidth
    ? wrapPlainText(dateText, regularFont, dateCfg.fontSize, dateCfg.maxWidth)
    : [dateText];
  drawPlainLines(page, dateLines, regularFont, {
    x: dateCfg.x,
    y: dateCfg.y,
    fontSize: dateCfg.fontSize,
    lineHeight: dateCfg.fontSize * 1.3,
    color: dateCfg.color,
    align: dateCfg.align,
    maxWidth: dateCfg.maxWidth,
  });

  // --- Signature block (fixed, comes from config, not from the CSV) ---
  const signatureCfg = config.signature;
  drawPlainLines(page, [signatureCfg.name], boldFont, {
    x: signatureCfg.x,
    y: signatureCfg.y,
    fontSize: signatureCfg.fontSizeName,
    lineHeight: signatureCfg.lineGap,
    color: signatureCfg.color,
    align: signatureCfg.align,
    maxWidth: signatureCfg.maxWidth,
  });

  const roleLines = signatureCfg.maxWidth
    ? wrapPlainText(signatureCfg.role, regularFont, signatureCfg.fontSizeRole, signatureCfg.maxWidth)
    : [signatureCfg.role];
  drawPlainLines(page, roleLines, regularFont, {
    x: signatureCfg.x,
    y: signatureCfg.y - signatureCfg.lineGap, // below the name
    fontSize: signatureCfg.fontSizeRole,
    lineHeight: signatureCfg.fontSizeRole * 1.3,
    color: signatureCfg.color,
    align: signatureCfg.align,
    maxWidth: signatureCfg.maxWidth,
  });

  return pdfDoc.save();
}
