// services.ts
// High-level operations used by the HTTP API (server.ts). Everything here
// works on bytes in memory — nothing is written to output/ — so the same
// functions can later be backed by a database / object storage without
// touching the PDF logic.

import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import {
  baseNameOf,
  hasDetections,
  nameFiles,
  planSplit,
  resolveDetections,
  sanitizeFileName,
  singleOutputName,
  type Detection,
  type SplitConfig,
} from '@certificados/page-planner';
import { parseStudentsCsv } from './csvReader';
import { generateCertificate, validateStudentLayout } from './certificateGenerator';
import { readPageTexts, recognizeNameCourse } from './certificateReader';
import { extractPages, mergeToBytes } from './certificateWriter';
import { UserError } from './errors';
import { decryptPdfBytes } from './pdfDecrypt';
import { sanitizeFilename } from './utils';
import type { CsvRowError, Student } from './types';

export interface StudentRow extends Student {
  /** Reason the certificate can't be generated (e.g. text too long), or null. */
  problem: string | null;
}

export interface CsvAnalysis {
  students: StudentRow[];
  rowErrors: CsvRowError[];
}

/** Parses an uploaded CSV and flags, per student, layout problems. */
export async function analyzeCsv(content: Buffer): Promise<CsvAnalysis> {
  const { students, errors } = await parseStudentsCsv(content);
  if (students.length === 0 && errors.length === 0) {
    throw new Error(
      'nenhum aluno encontrado — confira se o arquivo é um CSV com as colunas Nome, Curso, Carga Horária e Data de Conclusão'
    );
  }
  const rows: StudentRow[] = [];
  for (const student of students) {
    let problem: string | null = null;
    try {
      await validateStudentLayout(student);
    } catch (err) {
      problem = (err as Error).message;
    }
    rows.push({ ...student, problem });
  }
  return { students: rows, rowErrors: errors };
}

/** Validates a student object coming from the client (JSON body). */
export function parseStudentInput(value: unknown): Student {
  if (!value || typeof value !== 'object') {
    throw new Error('aluno inválido');
  }
  const v = value as Record<string, unknown>;
  const field = (key: string, label: string): string => {
    const raw = v[key];
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      throw new Error(`campo obrigatório ausente: "${label}"`);
    }
    return String(raw).trim();
  };
  const student: Student = {
    name: field('name', 'Nome'),
    course: field('course', 'Curso'),
    hours: field('hours', 'Carga Horária'),
    completionDate: field('completionDate', 'Data de Conclusão'),
  };
  if (typeof v.email === 'string' && v.email.trim() !== '') {
    student.email = v.email.trim();
  }
  return student;
}

export interface GeneratedFile {
  bytes: Uint8Array;
  fileName: string;
  contentType: string;
}

export interface GenerateResult {
  file: GeneratedFile | null;
  successes: { name: string; course: string; fileName: string }[];
  failures: { name: string; course: string; reason: string }[];
}

/** Returns `base`, or `base (2)`, `base (3)`... — whichever isn't taken yet. */
function uniqueName(base: string, ext: string, taken: Set<string>): string {
  let candidate = `${base}${ext}`;
  let counter = 2;
  while (taken.has(candidate.toLowerCase())) {
    candidate = `${base} (${counter})${ext}`;
    counter += 1;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Generates the certificates. `merged` returns a single PDF (the file to
 * upload to the signature portal); `zip` returns one PDF per student,
 * organized in a folder per course (same layout as the CLI's output/).
 * One student failing doesn't stop the batch.
 */
export async function generateCertificates(students: Student[], format: 'merged' | 'zip'): Promise<GenerateResult> {
  const successes: GenerateResult['successes'] = [];
  const failures: GenerateResult['failures'] = [];
  const pdfs: Uint8Array[] = [];
  const zip = new JSZip();
  const taken = new Set<string>();

  for (const student of students) {
    try {
      const bytes = await generateCertificate(student);
      const course = sanitizeFilename(student.course);
      const fileName = uniqueName(`${course}/${sanitizeFilename(student.name)}-${course}`, '.pdf', taken);
      if (format === 'merged') {
        pdfs.push(bytes);
      } else {
        zip.file(fileName, bytes);
      }
      successes.push({ name: student.name, course: student.course, fileName });
    } catch (err) {
      failures.push({ name: student.name, course: student.course, reason: (err as Error).message });
    }
  }

  if (successes.length === 0) {
    return { file: null, successes, failures };
  }

  const file: GeneratedFile =
    format === 'merged'
      ? { bytes: await mergeToBytes(pdfs), fileName: 'certificados.pdf', contentType: 'application/pdf' }
      : {
          bytes: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }),
          fileName: 'certificados.zip',
          contentType: 'application/zip',
        };

  return { file, successes, failures };
}

export interface SplitFileSummary {
  n: number;
  fileName: string;
  pages: number[];
  label: string;
  kind: 'group' | 'attached';
  recognized: { name: string; course: string } | null;
}

export interface SplitResult {
  file: GeneratedFile;
  totalPages: number;
  files: SplitFileSummary[];
  detections: Detection[];
  warnings: string[];
}

/** Number of pages, without extracting the text (cheaper). */
async function countPages(bytes: Uint8Array): Promise<number> {
  try {
    return (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
  } catch (err) {
    throw new UserError(`o arquivo enviado não é um PDF válido: ${(err as Error).message}`);
  }
}

/**
 * The split tool (docs/ferramentas-pdf/design.md §5): divides any PDF
 * according to `config`, planned by `planSplit` — the same function the
 * screen uses for its preview. Returns a ZIP (one PDF per planned file)
 * or a single PDF.
 */
export async function splitPdf(input: Uint8Array, sourceFileName: string, config: SplitConfig): Promise<SplitResult> {
  const decrypted = await decryptPdfBytes(input);

  // The text is only needed to detect the Certisign block and to recognize names.
  const needsText = hasDetections(config) || config.naming.kind === 'recognize';
  const texts = needsText ? await readPageTexts(decrypted) : null;
  const totalPages = texts ? texts.length : await countPages(decrypted);

  const { config: resolved, detections } = texts ? resolveDetections(config, texts) : { config, detections: [] };
  const plan = planSplit(totalPages, resolved);
  if (!plan.ok) {
    throw new UserError(plan.errors.join('; '), 422);
  }

  const named = nameFiles(plan, resolved.naming, {
    sourceFileName,
    recognize: texts ? (file) => recognizeNameCourse(texts[file.contentPages[0] - 1]) : undefined,
  });

  const source = await PDFDocument.load(decrypted, { ignoreEncryption: true });
  const toIndices = (pages: number[]) => pages.map((page) => page - 1);
  let file: GeneratedFile;
  if (plan.output === 'single') {
    file = {
      bytes: await extractPages(source, toIndices(plan.singlePages)),
      fileName: singleOutputName(sourceFileName),
      contentType: 'application/pdf',
    };
  } else {
    const zip = new JSZip();
    for (const f of named.files) {
      zip.file(f.fileName, await extractPages(source, toIndices(f.pages)));
    }
    file = {
      bytes: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }),
      fileName: `${baseNameOf(sourceFileName)}-separado.zip`,
      contentType: 'application/zip',
    };
  }

  return {
    file,
    totalPages,
    files: named.files.map((f) => ({
      n: f.n,
      fileName: plan.output === 'single' ? file.fileName : f.fileName,
      pages: f.pages,
      label: f.label,
      kind: f.kind,
      recognized: f.recognized,
    })),
    detections,
    warnings: [...plan.warnings, ...(plan.output === 'zip' ? named.warnings : [])],
  };
}

export interface MergeInput {
  name: string;
  bytes: Uint8Array;
}

/** `certificados-unidos.pdf` unless a valid name is given; always ends in .pdf. */
export function mergeOutputName(requested: unknown): string {
  const raw = typeof requested === 'string' ? requested.trim().replace(/\.pdf$/i, '') : '';
  return `${sanitizeFileName(raw, 'certificados-unidos')}.pdf`;
}

/**
 * The merge tool (design §6): joins the uploaded PDFs into one, in
 * `order` — indices into `files`; an index may repeat (duplicated item).
 * Without `order`, the upload order. Each file is decrypted and loaded
 * once, however many times it appears.
 */
export async function mergeUploadedPdfs(
  files: MergeInput[],
  order?: number[],
  outputName?: string
): Promise<GeneratedFile & { pageCount: number; itemCount: number }> {
  if (files.length === 0) {
    throw new UserError('envie pelo menos um PDF');
  }
  const sequence = order ?? files.map((_, i) => i);
  if (sequence.length === 0) {
    throw new UserError('a lista de arquivos está vazia');
  }
  for (const i of sequence) {
    if (!Number.isInteger(i) || i < 0 || i >= files.length) {
      throw new UserError(`ordem inválida: o item ${String(i)} não corresponde a nenhum arquivo enviado`);
    }
  }

  const loaded = new Map<number, PDFDocument>();
  for (const i of new Set(sequence)) {
    const file = files[i];
    // Signed files come back encrypted; copying their pages without
    // decrypting would produce blank pages (see pdfDecrypt.ts).
    try {
      const bytes = await decryptPdfBytes(file.bytes);
      loaded.set(i, await PDFDocument.load(bytes, { ignoreEncryption: true }));
    } catch (err) {
      if ((err as Error).message.includes("'qpdf' command not found")) throw err;
      throw new UserError(`"${file.name}": ${(err as Error).message}`);
    }
  }

  const output = await PDFDocument.create();
  for (const i of sequence) {
    const source = loaded.get(i)!;
    const pages = await output.copyPages(source, source.getPageIndices());
    pages.forEach((page) => output.addPage(page));
  }

  return {
    bytes: await output.save(),
    fileName: mergeOutputName(outputName),
    contentType: 'application/pdf',
    pageCount: output.getPageCount(),
    itemCount: sequence.length,
  };
}
