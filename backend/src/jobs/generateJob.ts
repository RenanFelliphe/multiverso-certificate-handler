// jobs/generateJob.ts
// Generator tool as a chunked job: 25 certificates per part (by default).
// Output: one merged PDF (to upload to the signature portal) or a ZIP with
// one PDF per student, in a folder per course. One student failing doesn't
// stop the job — it's listed in `failures`.
//
// Two sources (docs/ferramentas-pdf/design.md §4):
//   - a standalone CSV (students sent in the body, nothing written to the
//     database) — the default, below;
//   - certificates of the database (`source: "database"`, tools/dbJobs.ts).
// Neither is an official document: individual files get `-sem-assinatura`
// (design §4.1); only the signed PDFs of the database keep the plain name.

import { generateCertificate, generateCertificates } from '../certificateGenerator';
import { UserError } from '../errors';
import { parseStudentInput } from '../services';
import type { Student } from '../types';
import { sanitizeFilename } from '../utils';
import { UNSIGNED_SUFFIX, type CertificatePdfDeps } from '../tools/certificatePdfs';
import { dbGenerator, type DbGenerateInput } from '../tools/dbJobs';
import type { JobHandler, PreparedJob } from './engine';
import { PDF, ZIP, joinPdfs, joinZips, partFiles, sliceOf, zipOf } from './outputs';

export type GenerateFormat = 'merged' | 'zip';

export interface GenerateInput {
  source?: 'csv';
  format: GenerateFormat;
  students: Student[];
  /** Path inside the ZIP of each student (decided up front, unique). */
  fileNames: string[];
  /** Name of the CSV the students came from (history only). */
  sourceFileName?: string | null;
}

export type ToolGenerateInput = GenerateInput | DbGenerateInput;

interface Success {
  name: string;
  course: string;
  fileName: string;
}
interface Failure {
  name: string;
  course: string;
  reason: string;
}
interface PartSummary {
  successes: Success[];
  failures: Failure[];
}

/** `base`, or `base (2)`, `base (3)`... — whichever isn't taken yet. */
function uniqueName(base: string, ext: string, taken: Set<string>): string {
  let candidate = `${base}${ext}`;
  for (let counter = 2; taken.has(candidate.toLowerCase()); counter++) candidate = `${base} (${counter})${ext}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

export function prepareGenerate(body: unknown, chunkSize: number): PreparedJob<GenerateInput> {
  const { students, format, sourceFileName } = (body ?? {}) as { students?: unknown; format?: unknown; sourceFileName?: unknown };
  if (!Array.isArray(students) || students.length === 0) throw new UserError('nenhum aluno selecionado');
  if (format !== 'merged' && format !== 'zip') throw new UserError('formato inválido (use "merged" ou "zip")');
  let parsed: Student[];
  try {
    parsed = students.map(parseStudentInput);
  } catch (err) {
    throw new UserError((err as Error).message);
  }
  const taken = new Set<string>();
  const fileNames = parsed.map((student) => {
    const course = sanitizeFilename(student.course);
    return uniqueName(`${course}/${sanitizeFilename(student.name)}-${course}${UNSIGNED_SUFFIX}`, '.pdf', taken);
  });
  return {
    input: {
      format,
      students: parsed,
      fileNames,
      sourceFileName: typeof sourceFileName === 'string' && sourceFileName.trim() ? sourceFileName.trim().slice(0, 200) : null,
    },
    totalItems: parsed.length,
    chunkSize,
    partsTotal: Math.ceil(parsed.length / chunkSize),
  };
}

export const generateHandler: JobHandler<GenerateInput> = {
  kind: 'tool_generate',

  async processPart(job, index) {
    const { students, fileNames, format } = job.input;
    const [start, end] = sliceOf(index, job.chunkSize, students.length);
    const summary: PartSummary = { successes: [], failures: [] };

    // Merged: the part is drawn as ONE PDF (background and fonts embedded once).
    if (format === 'merged') {
      const slice = students.slice(start, end);
      const batch = await generateCertificates(slice);
      for (const i of batch.printed) {
        summary.successes.push({ name: slice[i].name, course: slice[i].course, fileName: fileNames[start + i] });
      }
      for (const f of batch.failures) {
        summary.failures.push({ name: slice[f.index].name, course: slice[f.index].course, reason: f.reason });
      }
      return { summary, file: batch.pdf ? { bytes: batch.pdf, contentType: PDF } : null };
    }

    const generated: { name: string; bytes: Uint8Array }[] = [];
    for (let i = start; i < end; i++) {
      const student = students[i];
      try {
        generated.push({ name: fileNames[i], bytes: await generateCertificate(student) });
        summary.successes.push({ name: student.name, course: student.course, fileName: fileNames[i] });
      } catch (err) {
        summary.failures.push({ name: student.name, course: student.course, reason: (err as Error).message });
      }
    }
    if (generated.length === 0) return { file: null, summary };
    return { summary, file: { bytes: await zipOf(generated), contentType: ZIP } };
  },

  async assemble(job, files) {
    const summaries = job.parts.map((p) => (p.summary ?? { successes: [], failures: [] }) as PartSummary);
    const successes = summaries.flatMap((s) => s.successes);
    const failures = summaries.flatMap((s) => s.failures);
    const summary = { successes, failures };
    if (successes.length === 0) return { file: null, summary };
    const parts = await partFiles(job.partsTotal, files.part);
    return {
      summary,
      file:
        job.input.format === 'merged'
          ? { bytes: await joinPdfs(parts), contentType: PDF, fileName: 'certificados.pdf' }
          : { bytes: await joinZips(parts), contentType: ZIP, fileName: 'certificados.zip' },
    };
  },
};

function generateHistory(job: { input: ToolGenerateInput }, result: { summary: Record<string, unknown> } | null) {
  const summary = (result?.summary ?? {}) as { successes?: { signed?: boolean }[]; failures?: unknown[] };
  const counts = {
    generated: summary.successes?.length ?? 0,
    failures: (summary.failures ?? []).slice(0, 200),
    failureCount: summary.failures?.length ?? 0,
  };
  if (job.input.source === 'database') {
    const { format, order, items, selection } = job.input;
    return {
      tool: 'generate' as const,
      settings: { source: 'database', format, order, ...selection },
      inputs: [{ name: 'Certificados do banco', certificates: items.length }],
      summary: { ...counts, signed: summary.successes?.filter((s) => s.signed).length ?? 0 },
    };
  }
  const { format, students, sourceFileName } = job.input;
  return {
    tool: 'generate' as const,
    settings: { source: 'csv', format },
    inputs: [{ name: sourceFileName ?? 'Planilha (CSV)', students: students.length }],
    summary: counts,
  };
}

/**
 * The generator with both sources: the standalone CSV and, with the
 * database deps, the certificates of the database.
 */
export function toolGenerateHandler(deps: CertificatePdfDeps): JobHandler<ToolGenerateInput> {
  const db = dbGenerator(deps);
  return {
    kind: 'tool_generate',
    processPart(job, index, files) {
      return job.input.source === 'database'
        ? db.processPart(job as Parameters<typeof db.processPart>[0], index)
        : generateHandler.processPart(job as Parameters<typeof generateHandler.processPart>[0], index, files);
    },
    assemble(job, files) {
      return job.input.source === 'database'
        ? db.assemble(job as Parameters<typeof db.assemble>[0], files)
        : generateHandler.assemble(job as Parameters<typeof generateHandler.assemble>[0], files);
    },
    history: generateHistory,
  };
}
