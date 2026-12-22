// tools/dbJobs.ts
// Chunked jobs over certificates of the database (plan F6, C8):
//
//   generator (tool_generate, source "database")  certificates chosen by
//       filters or checkboxes → ZIP in folders `Curso/Edição/` or ONE PDF in
//       the chosen order; not signed → `-sem-assinatura` (design §4.1).
//   bulk download (bulk_download)  every SIGNED certificate of a course or
//       an edition → ZIP in folders `Curso/Edição/`, 50 files per part.
//
// One certificate failing (canceled meanwhile, text that doesn't fit…)
// doesn't stop the job: it's listed in `failures`.

import type { Db } from '../db';
import { isUuid } from '../catalog/input';
import { UserError } from '../errors';
import type { JobHandler, PreparedJob } from '../jobs/engine';
import type { JobRecord } from '../jobs/types';
import { PDF, ZIP, joinPdfs, joinZips, partFiles, sliceOf, zipOf } from '../jobs/outputs';
import type { JobFiles, PartOutput, AssembleOutput } from '../jobs/engine';
import { sanitizeFileName } from '@certificados/page-planner';
import {
  UNSIGNED_SUFFIX,
  certificatePdf,
  certificateRenderer,
  certificatesPdf,
  selectCertificates,
  type CertificateItem,
  type CertificateOrder,
  type CertificatePdfDeps,
  type CertificateRenderer,
} from './certificatePdfs';

export interface DbGenerateInput {
  source: 'database';
  format: 'merged' | 'zip';
  order: CertificateOrder;
  items: CertificateItem[];
  /** How the certificates were chosen (to repeat from the history). */
  selection: { certificateIds?: string[]; filters?: Record<string, string> };
}

interface Success {
  name: string;
  course: string;
  edition: string;
  fileName: string;
  signed: boolean;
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

const ORDERS: CertificateOrder[] = ['name', 'course', 'manual'];

function cleanFilters(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  return out;
}

/** { certificateIds? | filters?, format: "merged" | "zip", order?: "name" | "course" | "manual" } */
export async function prepareDbGenerate(db: Db, body: unknown, chunkSize: number): Promise<PreparedJob<DbGenerateInput>> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.format !== 'merged' && b.format !== 'zip') throw new UserError('formato inválido (use "merged" ou "zip")');
  const order = (b.order ?? (b.certificateIds ? 'manual' : 'course')) as CertificateOrder;
  if (!ORDERS.includes(order)) throw new UserError('ordem inválida (use "name", "course" ou "manual")');
  const filters = b.certificateIds === undefined ? cleanFilters(b.filters) ?? {} : undefined;
  const items = await selectCertificates(db, { certificateIds: b.certificateIds, filters }, { order });
  return {
    input: {
      source: 'database',
      format: b.format,
      order,
      items,
      selection: filters ? { filters } : { certificateIds: items.map((i) => i.id) },
    },
    totalItems: items.length,
    chunkSize,
    partsTotal: Math.ceil(items.length / chunkSize),
  };
}

/** Part of a job over database certificates: one PDF (merged) or a ZIP of files. */
async function certificatesPart(
  renderer: CertificateRenderer,
  items: CertificateItem[],
  format: 'merged' | 'zip'
): Promise<PartOutput> {
  const loaded = await renderer.load(items.map((i) => i.id));
  const summary: PartSummary = { successes: [], failures: [] };
  const ok = [];
  const entries: { name: string; bytes: Uint8Array }[] = [];
  for (const item of items) {
    const cert = loaded.get(item.id)!;
    if (cert.kind === 'problem') {
      summary.failures.push({ name: item.studentName, course: item.courseName, reason: cert.reason });
      continue;
    }
    // Signed meanwhile (or the batch was canceled): the name says what the file really is.
    const signed = cert.kind === 'signed';
    let fileName = item.fileName;
    if (signed && fileName.endsWith(`${UNSIGNED_SUFFIX}.pdf`)) fileName = fileName.replace(`${UNSIGNED_SUFFIX}.pdf`, '.pdf');
    if (format === 'zip') {
      try {
        const bytes = await certificatePdf(cert);
        if (!bytes) throw new Error('nada para desenhar');
        entries.push({ name: fileName, bytes });
      } catch (err) {
        summary.failures.push({ name: item.studentName, course: item.courseName, reason: (err as Error).message });
        continue;
      }
    } else {
      ok.push(cert);
    }
    summary.successes.push({ name: item.studentName, course: item.courseName, edition: item.editionName, fileName, signed });
  }
  if (format === 'merged') {
    const pdf = await certificatesPdf(ok);
    return { summary, file: pdf ? { bytes: pdf.bytes, contentType: PDF } : null };
  }
  return { summary, file: entries.length ? { bytes: await zipOf(entries), contentType: ZIP } : null };
}

async function certificatesAssemble(
  job: JobRecord<{ format: 'merged' | 'zip' }>,
  files: JobFiles,
  names: { merged: (unsigned: boolean) => string; zip: string }
): Promise<AssembleOutput> {
  const summaries = job.parts.map((p) => (p.summary ?? { successes: [], failures: [] }) as PartSummary);
  const successes = summaries.flatMap((s) => s.successes);
  const failures = summaries.flatMap((s) => s.failures);
  const summary = { successes, failures, signed: successes.filter((s) => s.signed).length };
  if (successes.length === 0) return { file: null, summary };
  const parts = await partFiles(job.partsTotal, files.part);
  return {
    summary,
    file:
      job.input.format === 'merged'
        ? { bytes: await joinPdfs(parts), contentType: PDF, fileName: names.merged(successes.some((s) => !s.signed)) }
        : { bytes: await joinZips(parts), contentType: ZIP, fileName: names.zip },
  };
}

/** The database part of the generator (the CSV part stays in jobs/generateJob.ts). */
export function dbGenerator(deps: CertificatePdfDeps) {
  const renderer = certificateRenderer(deps);
  return {
    processPart(job: JobRecord<DbGenerateInput>, index: number) {
      const [start, end] = sliceOf(index, job.chunkSize, job.input.items.length);
      return certificatesPart(renderer, job.input.items.slice(start, end), job.input.format);
    },
    assemble(job: JobRecord<DbGenerateInput>, files: JobFiles) {
      return certificatesAssemble(job, files, {
        merged: (unsigned) => (unsigned ? `certificados${UNSIGNED_SUFFIX}.pdf` : 'certificados.pdf'),
        zip: 'certificados.zip',
      });
    },
  };
}

// ---------------------------------------------------------------------
// Bulk download (C8): ZIP of the signed certificates of a course/edition
// ---------------------------------------------------------------------

export interface BulkDownloadInput {
  format: 'zip';
  scope: { courseId: string; courseName: string; editionId: string | null; editionName: string | null };
  items: CertificateItem[];
}

/** { course } or { edition } (an edition implies its course). */
export async function prepareBulkDownload(db: Db, body: unknown, chunkSize: number): Promise<PreparedJob<BulkDownloadInput>> {
  const b = (body ?? {}) as Record<string, unknown>;
  const editionId = isUuid(b.edition) ? b.edition : null;
  const courseId = isUuid(b.course) ? b.course : null;
  if (!editionId && !courseId) throw new UserError('informe o curso ou a edição', 422, 'invalid_field');
  const [scope] = await db.query<{ course_id: string; course_name: string; edition_id: string | null; edition_name: string | null }>(
    editionId
      ? `select c.id as course_id, c.name as course_name, e.id as edition_id, e.name as edition_name
           from public.editions e join public.courses c on c.id = e.course_id
          where e.id = $1 and e.deleted_at is null and c.deleted_at is null`
      : `select c.id as course_id, c.name as course_name, null::uuid as edition_id, null::text as edition_name
           from public.courses c where c.id = $1 and c.deleted_at is null`,
    [editionId ?? courseId]
  );
  if (!scope) throw new UserError(editionId ? 'edição não encontrada' : 'curso não encontrado', 404, 'not_found');
  const filters = editionId ? { edition: editionId } : { course: courseId! };
  const items = await selectCertificates(db, { filters }, { order: 'course', signedOnly: true, limit: 20_000 });
  return {
    input: {
      format: 'zip',
      scope: { courseId: scope.course_id, courseName: scope.course_name, editionId: scope.edition_id, editionName: scope.edition_name },
      items,
    },
    totalItems: items.length,
    chunkSize,
    partsTotal: Math.ceil(items.length / chunkSize),
  };
}

export function bulkDownloadHandler(deps: CertificatePdfDeps): JobHandler<BulkDownloadInput> {
  const renderer = certificateRenderer(deps);
  return {
    kind: 'bulk_download',
    processPart(job, index) {
      const [start, end] = sliceOf(index, job.chunkSize, job.input.items.length);
      return certificatesPart(renderer, job.input.items.slice(start, end), 'zip');
    },
    assemble(job, files) {
      const { courseName, editionName } = job.input.scope;
      const base = sanitizeFileName(editionName ? `${courseName} - ${editionName}` : courseName, 'certificados');
      return certificatesAssemble(job, files, { merged: () => `${base}.pdf`, zip: `${base} - assinados.zip` });
    },
    history(job, result) {
      const { scope } = job.input;
      const summary = (result?.summary ?? {}) as { successes?: unknown[]; failures?: unknown[] };
      return {
        tool: 'bulk_download',
        settings: { course: scope.courseId, edition: scope.editionId },
        inputs: [
          {
            name: scope.editionName ? `${scope.courseName} › ${scope.editionName}` : scope.courseName,
            certificates: job.input.items.length,
          },
        ],
        summary: { files: summary.successes?.length ?? 0, failures: summary.failures ?? [] },
      };
    },
  };
}
