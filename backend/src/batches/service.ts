// batches/service.ts
// Signing batches (docs/banco-de-dados/design.md §5.6 and §12.2; plan B6).
//
//   create   pending certificates (any courses and editions) → in ONE
//            transaction: registration number (kept if the certificate
//            already had one from a canceled batch), template version of
//            the edition, every variable's final value (printed_variables),
//            first page and page count in the single PDF, status
//            in_signing. Any certificate that can't be printed (text that
//            doesn't fit, empty variable, no published template) blocks the
//            whole batch and nothing is written.
//   PDF      drawn afterwards as a chunked job (generateJob.ts), from the
//            frozen values — never from the current data.
//   cancel   owner (or the system, when the PDF generation fails for
//            good): certificates back to pending without the batch data,
//            keeping the registration number (design §9.1).
//
// Storage (bucket `certificates`, design §11):
//   batches/{id}/merged.pdf          sent to the Certisign
//   batches/{id}/signed-source.pdf   returned signed (signedJob.ts)
//   signed/{certificate_id}.pdf      final certificate

import type { TemplateDocument } from '@certificados/template-engine';
import { audit, type Actor } from '../audit';
import type { AuthUser } from '../auth';
import { isUuid } from '../catalog/input';
import type { Db } from '../db';
import { UserError } from '../errors';
import type { FileStore } from '../fileStore';
import { prepareCertificate } from '../templates/render';
import type { ResourceLoader, TemplateResources } from '../templates/resources';
import { editionTemplates } from '../templates/service';
import { certificatesData, type CertificateData } from '../templates/systemValues';
import { sanitizeFilename } from '../utils';

/** Most certificates in one batch (the Certisign limit is still being checked). */
export const MAX_BATCH_CERTIFICATES = 500;

export const mergedPath = (batchId: string) => `batches/${batchId}/merged.pdf`;
export const signedSourcePath = (batchId: string) => `batches/${batchId}/signed-source.pdf`;
export const signedPath = (certificateId: string) => `signed/${certificateId}.pdf`;

const iso = (v: Date | string | null): string | null => (v === null ? null : v instanceof Date ? v.toISOString() : String(v));
const isoDate = (v: Date | string): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const json = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T));

export type BatchStatus = 'awaiting_signature' | 'signed' | 'canceled';

// ---------------------------------------------------------------------
// Pending certificates (what "Novo lote" offers)
// ---------------------------------------------------------------------

export interface Candidate {
  id: string;
  studentName: string;
  courseId: string;
  courseName: string;
  editionId: string;
  editionName: string;
  completionDate: string;
  hours: number;
  /** Kept from a canceled batch, or null (assigned when the batch is created). */
  registrationLabel: string | null;
  importedAt: string;
}

export interface CandidateEdition {
  id: string;
  name: string;
  startsOn: string;
  courseId: string;
  courseName: string;
  count: number;
  /** Template the edition prints with; null = it can't issue (no template or never published). */
  template: { id: string; name: string; version: number } | null;
  problem: string | null;
}

export async function listCandidates(db: Db, query: Record<string, unknown>): Promise<{ items: Candidate[]; editions: CandidateEdition[] }> {
  const courseId = isUuid(query.courseId) ? query.courseId : null;
  const editionId = isUuid(query.editionId) ? query.editionId : null;
  const rows = await db.query<{
    id: string;
    student_name: string;
    course_id: string;
    course_name: string;
    edition_id: string;
    edition_name: string;
    starts_on: Date | string;
    completion_date: Date | string;
    hours: number;
    registration_label: string | null;
    created_at: Date | string;
  }>(
    `select v.id, v.student_name, v.course_id, v.course_name, v.edition_id, v.edition_name, e.starts_on,
            v.completion_date, v.effective_hours::float8 as hours, v.registration_label, v.created_at
       from public.certificates_overview v
       join public.editions e on e.id = v.edition_id
      where v.status = 'pending' and not v.hidden_by_deletion
        and ($1::uuid is null or v.course_id = $1::uuid)
        and ($2::uuid is null or v.edition_id = $2::uuid)
      order by v.course_name, e.starts_on desc, v.edition_name, v.student_name
      limit 5000`,
    [courseId, editionId]
  );
  const items: Candidate[] = rows.map((r) => ({
    id: r.id,
    studentName: r.student_name,
    courseId: r.course_id,
    courseName: r.course_name,
    editionId: r.edition_id,
    editionName: r.edition_name,
    completionDate: isoDate(r.completion_date),
    hours: Number(r.hours),
    registrationLabel: r.registration_label,
    importedAt: iso(r.created_at)!,
  }));

  const editions = new Map<string, CandidateEdition>();
  for (const r of rows) {
    const found = editions.get(r.edition_id);
    if (found) found.count += 1;
    else {
      editions.set(r.edition_id, {
        id: r.edition_id,
        name: r.edition_name,
        startsOn: isoDate(r.starts_on),
        courseId: r.course_id,
        courseName: r.course_name,
        count: 1,
        template: null,
        problem: null,
      });
    }
  }
  const templates = await editionTemplates(db, [...editions.keys()]);
  for (const edition of editions.values()) {
    const t = templates.get(edition.id);
    if (!t) edition.problem = 'o curso não tem template: escolha um na página do curso';
    else if (!t.version) edition.problem = `o template "${t.templateName}" nunca foi publicado`;
    else edition.template = { id: t.templateId, name: t.templateName, version: t.version.number };
  }
  return { items, editions: [...editions.values()] };
}

// ---------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------

export interface BatchProblem {
  certificateId: string;
  studentName: string;
  courseName: string;
  editionName: string;
  problem: string;
}

/** Certificates that can't be printed: nothing was written. */
export class BatchBlocked extends UserError {
  constructor(readonly problems: BatchProblem[]) {
    super(
      problems.length === 1
        ? `o lote não foi criado: ${problems[0].studentName} — ${problems[0].problem}`
        : `o lote não foi criado: ${problems.length} certificados têm problemas (tire-os da seleção ou corrija)`,
      422,
      'batch_blocked',
      { problems }
    );
  }
}

function certificateIds(body: unknown): string[] {
  const raw = (body as { certificateIds?: unknown } | null)?.certificateIds;
  if (!Array.isArray(raw) || raw.length === 0) throw new UserError('selecione pelo menos um certificado pendente', 422, 'invalid_field');
  if (!raw.every(isUuid)) throw new UserError('há certificados inválidos na seleção', 422, 'invalid_field');
  const ids = [...new Set(raw as string[])];
  if (ids.length > MAX_BATCH_CERTIFICATES) {
    throw new UserError(`um lote tem no máximo ${MAX_BATCH_CERTIFICATES} certificados (selecionados: ${ids.length})`, 422, 'batch_too_large');
  }
  return ids;
}

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base' });

/** Order of the certificates in the PDF: course, edition (oldest first), student. */
function batchOrder(a: CertificateData, b: CertificateData): number {
  return (
    collator.compare(a.facts.courseName, b.facts.courseName) ||
    a.facts.edition.startsOn.localeCompare(b.facts.edition.startsOn) ||
    collator.compare(a.facts.edition.name, b.facts.edition.name) ||
    collator.compare(a.facts.studentName, b.facts.studentName)
  );
}

export interface CreatedBatch {
  id: string;
  number: number;
  certificateCount: number;
  pageCount: number;
}

export async function createBatch(db: Db, resources: ResourceLoader, user: AuthUser, body: unknown): Promise<CreatedBatch> {
  const ids = certificateIds(body);

  // Fonts and images of the templates involved, loaded before the
  // transaction (they're read from the database and the bucket).
  const editionsBefore = await db.query<{ edition_id: string }>(
    'select distinct edition_id from public.certificates where id = any($1::uuid[])',
    [ids]
  );
  const loaded = new Map<string, TemplateResources>();
  for (const t of (await editionTemplates(db, editionsBefore.map((e) => e.edition_id))).values()) {
    if (t.version && !loaded.has(t.version.id)) loaded.set(t.version.id, await resources.load(t.version.document));
  }

  return db.tx(async (tx) => {
    // 1. Lock the certificates: two people batching the same ones can't both win.
    const locked = await tx.query<{ id: string; status: string; hidden: boolean; registration_number: number | null }>(
      `select c.id, c.status, c.registration_number,
              (s.deleted_at is not null or co.deleted_at is not null or e.deleted_at is not null) as hidden
         from public.certificates c
         join public.students s on s.id = c.student_id
         join public.courses co on co.id = c.course_id
         join public.editions e on e.id = c.edition_id
        where c.id = any($1::uuid[])
        for update of c`,
      [ids]
    );
    if (locked.length !== ids.length) {
      throw new UserError(`${ids.length - locked.length} certificado(s) da seleção não existem mais; atualize a lista`, 409, 'stale_selection');
    }
    const notPending = locked.filter((c) => c.status !== 'pending');
    if (notPending.length > 0) {
      throw new UserError(
        `${notPending.length} certificado(s) da seleção já não estão pendentes (entraram em outro lote ou foram cancelados); atualize a lista`,
        409,
        'stale_selection'
      );
    }
    if (locked.some((c) => c.hidden)) {
      throw new UserError('a seleção tem certificados de aluno, curso ou edição excluídos', 409, 'stale_selection');
    }

    // 2. Order, then registration numbers in that order (a canceled batch's number is kept).
    const firstRead = await certificatesData(tx, ids);
    const ordered = ids.map((id) => ({ id, data: firstRead.get(id)! })).sort((a, b) => batchOrder(a.data, b.data));
    const numbered = new Set(locked.filter((c) => c.registration_number !== null).map((c) => c.id));
    for (const { id } of ordered) {
      if (numbered.has(id)) continue;
      await tx.query(
        `update public.certificates c
            set registration_year = extract(year from c.completion_date)::smallint,
                registration_number = public.next_registration_number(c.course_id, extract(year from c.completion_date)::smallint)
          where c.id = $1`,
        [id]
      );
    }
    const data = await certificatesData(tx, ids);

    // 3. Template version of each edition, and the final values.
    const editionOf = new Map(
      (
        await tx.query<{ id: string; edition_id: string }>('select id, edition_id from public.certificates where id = any($1::uuid[])', [ids])
      ).map((r) => [r.id, r.edition_id])
    );
    const templates = await editionTemplates(tx, [...new Set(editionOf.values())]);
    const problems: BatchProblem[] = [];
    const rows: Record<string, unknown>[] = [];
    let page = 1;
    for (const { id } of ordered) {
      const cert = data.get(id)!;
      const who = {
        certificateId: id,
        studentName: cert.facts.studentName,
        courseName: cert.facts.courseName,
        editionName: cert.facts.edition.name,
      };
      const template = templates.get(editionOf.get(id)!);
      if (!template) {
        problems.push({ ...who, problem: 'o curso não tem template: escolha um na página do curso' });
        continue;
      }
      if (!template.version) {
        problems.push({ ...who, problem: `o template "${template.templateName}" nunca foi publicado` });
        continue;
      }
      const doc: TemplateDocument = template.version.document;
      const res = loaded.get(template.version.id);
      if (!res) {
        throw new UserError('um template foi publicado enquanto o lote era criado; tente de novo', 409, 'template_changed');
      }
      const prepared = prepareCertificate(doc, res, { system: cert.system, row: cert.row });
      if (prepared.problems.length > 0) {
        problems.push({ ...who, problem: prepared.problems.join('; ') });
        continue;
      }
      rows.push({
        id,
        batch_page: page,
        page_count: prepared.pageCount,
        version_id: template.version.id,
        name: cert.facts.studentName,
        course: cert.facts.courseName,
        hours: cert.facts.hours,
        date: cert.system.data_conclusao,
        variables: prepared.values,
      });
      page += prepared.pageCount;
    }
    if (problems.length > 0) throw new BatchBlocked(problems);

    // 4. The batch, and the certificates in it.
    const pageCount = page - 1;
    const [batch] = await tx.query<{ id: string; number: number }>(
      `insert into public.signing_batches (certificate_count, page_count, created_by)
       values ($1, $2, $3) returning id, number`,
      [rows.length, pageCount, user.id]
    );
    await tx.query(
      `update public.certificates c
          set status = 'in_signing', signing_batch_id = $1, batch_page = x.batch_page, page_count = x.page_count,
              template_version_id = x.version_id, printed_name = x.name, printed_course = x.course,
              printed_hours = x.hours, printed_date = x.date, printed_variables = x.variables
         from jsonb_to_recordset($2::jsonb) as x(
                id uuid, batch_page integer, page_count smallint, version_id uuid,
                name text, course text, hours numeric, date text, variables jsonb)
        where c.id = x.id`,
      [batch.id, JSON.stringify(rows)]
    );
    const courses = [...new Set(ordered.map(({ data: d }) => d.facts.courseName))];
    await audit(tx, user, 'signing_batch.create', 'signing_batch', batch.id, {
      number: batch.number,
      certificates: rows.length,
      pages: pageCount,
      courses,
      certificateIds: ordered.map((o) => o.id),
    });
    return { id: batch.id, number: batch.number, certificateCount: rows.length, pageCount };
  });
}

// ---------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------

export interface BatchSummary {
  id: string;
  number: number;
  status: BatchStatus;
  certificateCount: number;
  pageCount: number;
  /** The single PDF exists (generation finished). */
  pdfReady: boolean;
  mergedSize: number | null;
  courses: { name: string; count: number }[];
  createdAt: string;
  createdBy: string | null;
  signedAt: string | null;
  canceledAt: string | null;
  canceledBy: string | null;
  cancelReason: string | null;
}

interface BatchRow {
  id: string;
  number: number;
  status: BatchStatus;
  certificate_count: number;
  page_count: number;
  merged_path: string | null;
  merged_size: number | string | null;
  signed_source_path: string | null;
  created_at: Date | string;
  created_by_name: string | null;
  signed_at: Date | string | null;
  canceled_at: Date | string | null;
  canceled_by_name: string | null;
  cancel_reason: string | null;
  courses: { name: string; count: number }[] | string | null;
}

const BATCH_SELECT = `
  select b.id, b.number, b.status, b.certificate_count, b.page_count, b.merged_path, b.merged_size,
         b.signed_source_path, b.created_at, p.full_name as created_by_name, b.signed_at, b.canceled_at,
         cp.full_name as canceled_by_name, b.cancel_reason,
         (select jsonb_agg(jsonb_build_object('name', x.name, 'count', x.n) order by x.name)
            from (select co.name, count(*)::int as n from public.certificates c
                    join public.courses co on co.id = c.course_id
                   where c.signing_batch_id = b.id group by co.name) x) as courses
    from public.signing_batches b
    left join public.profiles p on p.id = b.created_by
    left join public.profiles cp on cp.id = b.canceled_by`;

function summary(row: BatchRow): BatchSummary {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    certificateCount: row.certificate_count,
    pageCount: row.page_count,
    pdfReady: row.merged_path !== null,
    mergedSize: row.merged_size === null ? null : Number(row.merged_size),
    courses: json<BatchSummary['courses'] | null>(row.courses) ?? [],
    createdAt: iso(row.created_at)!,
    createdBy: row.created_by_name,
    signedAt: iso(row.signed_at),
    canceledAt: iso(row.canceled_at),
    canceledBy: row.canceled_by_name,
    cancelReason: row.cancel_reason,
  };
}

export async function listBatches(db: Db, query: Record<string, unknown>): Promise<BatchSummary[]> {
  const status = ['awaiting_signature', 'signed', 'canceled'].includes(String(query.status)) ? String(query.status) : null;
  const rows = await db.query<BatchRow>(
    `${BATCH_SELECT} where ($1::text is null or b.status::text = $1) order by b.created_at desc limit 300`,
    [status]
  );
  return rows.map(summary);
}

async function batchRow(db: Db, id: string): Promise<BatchRow> {
  const [row] = await db.query<BatchRow>(`${BATCH_SELECT} where b.id = $1`, [id]);
  if (!row) throw new UserError('lote não encontrado', 404, 'not_found');
  return row;
}

export interface BatchCertificate {
  id: string;
  batchPage: number;
  pageCount: number;
  studentName: string;
  courseName: string;
  editionName: string;
  registrationLabel: string | null;
  verificationCode: string;
  status: string;
  signed: boolean;
}

export interface BatchDetail extends BatchSummary {
  certificates: BatchCertificate[];
}

export async function getBatch(db: Db, id: string): Promise<BatchDetail> {
  const row = await batchRow(db, id);
  const certificates = await db.query<{
    id: string;
    batch_page: number;
    page_count: number;
    printed_name: string;
    printed_course: string;
    edition_name: string;
    registration_label: string | null;
    verification_code: string;
    status: string;
    signed_path: string | null;
  }>(
    `select v.id, v.batch_page, v.page_count, v.printed_name, v.printed_course, v.edition_name,
            v.registration_label, v.verification_code, v.status, v.signed_path
       from public.certificates_overview v
      where v.signing_batch_id = $1
      order by v.batch_page`,
    [id]
  );
  return {
    ...summary(row),
    certificates: certificates.map((c) => ({
      id: c.id,
      batchPage: c.batch_page,
      pageCount: c.page_count,
      studentName: c.printed_name,
      courseName: c.printed_course,
      editionName: c.edition_name,
      registrationLabel: c.registration_label,
      verificationCode: c.verification_code,
      status: c.status,
      signed: c.signed_path !== null,
    })),
  };
}

/** The certificates of a batch in PDF order (what the jobs work on). */
export async function batchMap(
  db: Db,
  batchId: string
): Promise<{ id: string; batchPage: number; pageCount: number; printedName: string }[]> {
  const rows = await db.query<{ id: string; batch_page: number; page_count: number; printed_name: string }>(
    `select id, batch_page, page_count, printed_name from public.certificates
      where signing_batch_id = $1 and status = 'in_signing' order by batch_page`,
    [batchId]
  );
  return rows.map((r) => ({ id: r.id, batchPage: r.batch_page, pageCount: r.page_count, printedName: r.printed_name }));
}

export interface BatchState {
  id: string;
  number: number;
  status: BatchStatus;
  certificateCount: number;
  pageCount: number;
  mergedPath: string | null;
}

export async function batchState(db: Db, id: string, { lock = false } = {}): Promise<BatchState> {
  const [row] = await db.query<{
    id: string;
    number: number;
    status: BatchStatus;
    certificate_count: number;
    page_count: number;
    merged_path: string | null;
  }>(
    `select id, number, status, certificate_count, page_count, merged_path from public.signing_batches where id = $1 ${lock ? 'for update' : ''}`,
    [id]
  );
  if (!row) throw new UserError('lote não encontrado', 404, 'not_found');
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    certificateCount: row.certificate_count,
    pageCount: row.page_count,
    mergedPath: row.merged_path,
  };
}

const LINK_SECONDS = 15 * 60;

/** Download link of the single PDF (to send to the Certisign). */
export async function mergedDownload(db: Db, store: FileStore, id: string) {
  const row = await batchRow(db, id);
  if (!row.merged_path) throw new UserError('o PDF do lote ainda não foi gerado', 409, 'pdf_not_ready');
  const fileName = `lote-${row.number}.pdf`;
  return {
    url: await store.signedUrl(row.merged_path, LINK_SECONDS, fileName),
    fileName,
    size: row.merged_size === null ? 0 : Number(row.merged_size),
  };
}

/** Download link of one signed certificate of the batch. */
export async function signedDownload(db: Db, store: FileStore, batchId: string, certificateId: string) {
  const [row] = await db.query<{ signed_path: string | null; printed_name: string; printed_course: string }>(
    'select signed_path, printed_name, printed_course from public.certificates where id = $1 and signing_batch_id = $2',
    [certificateId, batchId]
  );
  if (!row) throw new UserError('certificado não encontrado neste lote', 404, 'not_found');
  if (!row.signed_path) throw new UserError('o certificado ainda não foi assinado', 409, 'not_signed');
  let fileName: string;
  try {
    fileName = `${sanitizeFilename(row.printed_name)}-${sanitizeFilename(row.printed_course)}.pdf`;
  } catch {
    fileName = `certificado-${certificateId}.pdf`;
  }
  return { url: await store.signedUrl(row.signed_path, LINK_SECONDS, fileName), fileName, size: 0 };
}

// ---------------------------------------------------------------------
// Cancel
// ---------------------------------------------------------------------

/**
 * Batch → canceled; its certificates back to pending without the batch
 * data (printed text, template version, pages), keeping the
 * registration number. Only a batch still awaiting signature.
 */
export async function cancelBatchTx(tx: Db, actor: Actor | null, batchId: string, reason: string | null, { automatic = false } = {}) {
  const batch = await batchState(tx, batchId, { lock: true });
  if (batch.status === 'signed') {
    throw new UserError('o lote já foi assinado: cancele os certificados um a um, se for o caso', 409, 'batch_signed');
  }
  if (batch.status === 'canceled') throw new UserError('o lote já está cancelado', 409, 'batch_canceled');
  const released = await tx.query<{ id: string }>(
    `update public.certificates
        set status = 'pending', signing_batch_id = null, batch_page = null, page_count = null,
            template_version_id = null, printed_name = null, printed_course = null, printed_hours = null,
            printed_date = null, printed_variables = null
      where signing_batch_id = $1 and status = 'in_signing'
      returning id`,
    [batchId]
  );
  await tx.query(
    `update public.signing_batches
        set status = 'canceled', canceled_at = now(), canceled_by = $2, cancel_reason = $3
      where id = $1`,
    [batchId, automatic ? null : (actor?.id ?? null), reason]
  );
  await audit(tx, actor, automatic ? 'signing_batch.auto_cancel' : 'signing_batch.cancel', 'signing_batch', batchId, {
    number: batch.number,
    reason,
    released: released.length,
  });
  return released.map((r) => r.id);
}

/** Removes signed files that a return in progress may have uploaded (best effort). */
export async function removeSignedFiles(store: FileStore, batchId: string, certificateIds: string[]): Promise<void> {
  try {
    await store.remove([...certificateIds.map(signedPath), signedSourcePath(batchId)]);
  } catch (err) {
    console.error(`limpeza dos arquivos assinados do lote ${batchId} falhou: ${(err as Error).message}`);
  }
}
