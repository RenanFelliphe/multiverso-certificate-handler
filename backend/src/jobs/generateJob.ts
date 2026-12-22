// jobs/generateJob.ts
// Generator tool as a chunked job: 25 certificates per part (by default).
// Output: one merged PDF (to upload to the signature portal) or a ZIP with
// one PDF per student, in a folder per course. One student failing doesn't
// stop the job — it's listed in `failures`.

import { generateCertificate, generateCertificates } from '../certificateGenerator';
import { UserError } from '../errors';
import { parseStudentInput } from '../services';
import type { Student } from '../types';
import { sanitizeFilename } from '../utils';
import type { JobHandler, PreparedJob } from './engine';
import { PDF, ZIP, joinPdfs, joinZips, partFiles, sliceOf, zipOf } from './outputs';

export type GenerateFormat = 'merged' | 'zip';

export interface GenerateInput {
  format: GenerateFormat;
  students: Student[];
  /** Path inside the ZIP of each student (decided up front, unique). */
  fileNames: string[];
}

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
  const { students, format } = (body ?? {}) as { students?: unknown; format?: unknown };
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
    return uniqueName(`${course}/${sanitizeFilename(student.name)}-${course}`, '.pdf', taken);
  });
  return {
    input: { format, students: parsed, fileNames },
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
