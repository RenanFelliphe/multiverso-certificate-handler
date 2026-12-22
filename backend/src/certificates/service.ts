// certificates/service.ts
// Consultation of the certificates and the actions on one of them
// (M8: plan B8 and C7; docs/banco-de-dados/design.md §6,
// docs/cursos-alunos-dashboards/design.md §9.7):
//
//   - list with filters (course, edition, student, status, batch, import,
//     completion period, name or code), paginated, with counts by status;
//   - detail with history (audit log + import + batch);
//   - correct a `pending` one: hours (override) and completion date;
//   - cancel with a reason: `pending` admin/owner, `signed` owner only;
//     `in_signing` never (the batch is canceled instead);
//   - second copy (reissue): cancels and creates a new `pending` one in the
//     same edition with the same data, pointing to the old one; signed
//     original → owner only;
//   - download link of the signed PDF.
//
// Certificates of a deleted student/course/edition are hidden
// (hidden_by_deletion): they don't show up and can't be changed.

import { audit } from '../audit';
import { assertOwner, type AuthUser } from '../auth';
import { Input, isUuid, isoDate, pagination, queryText } from '../catalog/input';
import type { Db } from '../db';
import { UserError } from '../errors';
import type { FileStore } from '../fileStore';
import { nameKey } from '../nameNormalizer';
import { sanitizeFilename } from '../utils';

export const CERTIFICATE_STATUSES = ['pending', 'in_signing', 'signed', 'canceled'] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];

const iso = (v: Date | string | null): string | null => (v === null ? null : v instanceof Date ? v.toISOString() : String(v));

export interface CertificateSummary {
  id: string;
  studentId: string;
  studentName: string;
  studentEmail: string | null;
  courseId: string;
  courseName: string;
  editionId: string;
  editionName: string;
  status: CertificateStatus;
  verificationCode: string;
  registrationLabel: string | null;
  completionDate: string;
  hours: number;
  /** Hours different from the course default (partial certificate). */
  hoursOverride: number | null;
  batch: { id: string; number: number } | null;
  signedAt: string | null;
  canceledAt: string | null;
  /** This one is a second copy of… */
  replacesId: string | null;
  /** …and this one was replaced by (the active second copy). */
  replacedById: string | null;
  createdAt: string;
}

interface SummaryRow {
  id: string;
  student_id: string;
  student_name: string;
  student_email: string | null;
  course_id: string;
  course_name: string;
  edition_id: string;
  edition_name: string;
  status: CertificateStatus;
  verification_code: string;
  registration_label: string | null;
  completion_date: string;
  hours: number;
  hours_override: number | null;
  signing_batch_id: string | null;
  batch_number: number | null;
  signed_at: Date | string | null;
  canceled_at: Date | string | null;
  replaces_certificate_id: string | null;
  replaced_by_id: string | null;
  created_at: Date | string;
}

const SELECT = `
  select v.id, v.student_id, v.student_name, v.student_email, v.course_id, v.course_name,
         v.edition_id, v.edition_name, v.status, v.verification_code, v.registration_label,
         v.completion_date::text as completion_date, v.effective_hours::float8 as hours,
         v.hours_override::float8 as hours_override, v.signing_batch_id, b.number as batch_number,
         v.signed_at, v.canceled_at, v.replaces_certificate_id,
         (select r.id from public.certificates r where r.replaces_certificate_id = v.id
           order by r.created_at desc limit 1) as replaced_by_id,
         v.created_at
    from public.certificates_overview v
    left join public.signing_batches b on b.id = v.signing_batch_id
   where not v.hidden_by_deletion`;

function summary(row: SummaryRow): CertificateSummary {
  return {
    id: row.id,
    studentId: row.student_id,
    studentName: row.student_name,
    studentEmail: row.student_email,
    courseId: row.course_id,
    courseName: row.course_name,
    editionId: row.edition_id,
    editionName: row.edition_name,
    status: row.status,
    verificationCode: row.verification_code,
    registrationLabel: row.registration_label,
    completionDate: row.completion_date,
    hours: Number(row.hours),
    hoursOverride: row.hours_override === null ? null : Number(row.hours_override),
    batch: row.signing_batch_id && row.batch_number !== null ? { id: row.signing_batch_id, number: row.batch_number } : null,
    signedAt: iso(row.signed_at),
    canceledAt: iso(row.canceled_at),
    replacesId: row.replaces_certificate_id,
    replacedById: row.replaced_by_id,
    createdAt: iso(row.created_at)!,
  };
}

/** "7kq2 m9xa" → "7KQ2M9XA": what a verification code looks like without the hyphen. */
export function codeKey(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// ---------------------------------------------------------------------
// List
// ---------------------------------------------------------------------

export interface CertificatePage {
  items: CertificateSummary[];
  total: number;
  page: number;
  pageSize: number;
  /** Totals by status under the same filters (except the status one). */
  byStatus: Record<CertificateStatus, number>;
}

export async function listCertificates(db: Db, query: Record<string, unknown>): Promise<CertificatePage> {
  const { page, pageSize, offset } = pagination(query, { defaultSize: 50, maxSize: 500 });
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: (n: string) => string, value: unknown) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };

  const q = queryText(query, 'q');
  if (q) {
    const key = nameKey(q);
    const code = codeKey(q);
    const parts: string[] = [];
    if (key) {
      params.push(key);
      parts.push(`(select s.name_key from public.students s where s.id = v.student_id) like '%' || $${params.length} || '%'`);
    }
    if (code.length >= 3) {
      params.push(code);
      parts.push(`replace(v.verification_code, '-', '') like '%' || $${params.length} || '%'`);
    }
    where.push(parts.length ? `(${parts.join(' or ')})` : 'false');
  }
  for (const [field, column] of [
    ['course', 'v.course_id'],
    ['edition', 'v.edition_id'],
    ['student', 'v.student_id'],
    ['batch', 'v.signing_batch_id'],
    ['import', 'v.import_id'],
  ] as const) {
    const value = queryText(query, field);
    if (value) add((n) => `${column} = ${n}`, isUuid(value) ? value : null);
  }
  const from = isoDate(queryText(query, 'from'));
  if (from) add((n) => `v.completion_date >= ${n}::date`, from);
  const to = isoDate(queryText(query, 'to'));
  if (to) add((n) => `v.completion_date <= ${n}::date`, to);

  const filter = where.map((w) => ` and ${w}`).join('');
  const counts = await db.query<{ status: CertificateStatus; n: number }>(
    `select v.status, count(*)::int as n from public.certificates_overview v
      where not v.hidden_by_deletion${filter} group by v.status`,
    params
  );
  const byStatus = Object.fromEntries(CERTIFICATE_STATUSES.map((s) => [s, 0])) as Record<CertificateStatus, number>;
  for (const c of counts) byStatus[c.status] = c.n;

  const statuses = queryText(query, 'status')
    .split(',')
    .filter((s): s is CertificateStatus => (CERTIFICATE_STATUSES as readonly string[]).includes(s));
  let statusFilter = '';
  if (statuses.length) {
    params.push(JSON.stringify(statuses));
    statusFilter = ` and v.status::text in (select jsonb_array_elements_text($${params.length}::jsonb))`;
  }
  const total = statuses.length ? statuses.reduce((sum, s) => sum + byStatus[s], 0) : Object.values(byStatus).reduce((a, b) => a + b, 0);

  const order =
    queryText(query, 'order') === 'name'
      ? 'v.student_name, v.completion_date desc'
      : 'v.completion_date desc, v.student_name, v.created_at desc';
  const rows = await db.query<SummaryRow>(
    `${SELECT}${filter}${statusFilter} order by ${order} limit ${pageSize} offset ${offset}`,
    params
  );
  return { items: rows.map(summary), total, page, pageSize, byStatus };
}

// ---------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------

export interface HistoryEvent {
  at: string;
  action: string;
  /** What happened, for people. */
  label: string;
  by: string | null;
  details: Record<string, unknown>;
  link: { kind: 'batch' | 'certificate' | 'import' | 'student'; id: string } | null;
}

export interface CertificateDetail extends CertificateSummary {
  sourceData: Record<string, unknown>;
  printed: { name: string; course: string; hours: number; date: string; variables: Record<string, unknown> | null } | null;
  templateVersion: { id: string; templateId: string; templateName: string; version: number } | null;
  import: { id: string; fileName: string; createdAt: string; by: string | null } | null;
  cancel: { at: string; by: string | null; reason: string | null } | null;
  signed: boolean;
  createdBy: string | null;
  updatedAt: string;
  history: HistoryEvent[];
}

const ACTION_LABELS: Record<string, string> = {
  'certificate.update': 'Dados corrigidos',
  'certificate.cancel': 'Cancelado',
  'certificate.reissue': 'Segunda via emitida',
  'certificate.move_student': 'Movido na mesclagem de alunos',
};

export function actionLabel(action: string, details: Record<string, unknown>): string {
  if (action === 'certificate.reissue' && details.replaces) return 'Emitido como segunda via';
  if (action === 'certificate.reissue' && details.replacedBy) return 'Substituído por segunda via';
  return ACTION_LABELS[action] ?? action;
}

/** Events of a set of certificates, newest first: import, batch, signature and the audit log. */
export async function certificateEvents(db: Db, ids: string[]): Promise<(HistoryEvent & { certificateId: string })[]> {
  if (ids.length === 0) return [];
  const list = JSON.stringify(ids);
  const idsSql = `(select x::uuid from jsonb_array_elements_text($1::jsonb) x)`;
  const audits = await db.query<{
    entity_id: string;
    action: string;
    details: Record<string, unknown> | string;
    created_at: Date | string;
    by: string | null;
  }>(
    `select a.entity_id, a.action, a.details, a.created_at, p.full_name as by
       from public.audit_log a left join public.profiles p on p.id = a.actor_id
      where a.entity = 'certificate' and a.entity_id in (select x from jsonb_array_elements_text($1::jsonb) x)`,
    [list]
  );
  const facts = await db.query<{
    id: string;
    course_name: string;
    created_at: Date | string;
    created_by: string | null;
    import_id: string | null;
    file_name: string | null;
    imported_at: Date | string | null;
    imported_by: string | null;
    batch_id: string | null;
    batch_number: number | null;
    batch_at: Date | string | null;
    batch_by: string | null;
    signed_at: Date | string | null;
    replaces_certificate_id: string | null;
  }>(
    `select c.id, co.name as course_name, c.created_at, cp.full_name as created_by,
            i.id as import_id, i.file_name, i.created_at as imported_at, ip.full_name as imported_by,
            b.id as batch_id, b.number as batch_number, b.created_at as batch_at, bp.full_name as batch_by,
            c.signed_at, c.replaces_certificate_id
       from public.certificates c
       join public.courses co on co.id = c.course_id
       left join public.profiles cp on cp.id = c.created_by
       left join public.imports i on i.id = c.import_id
       left join public.profiles ip on ip.id = i.imported_by
       left join public.signing_batches b on b.id = c.signing_batch_id
       left join public.profiles bp on bp.id = b.created_by
      where c.id in ${idsSql}`,
    [list]
  );
  const events: (HistoryEvent & { certificateId: string })[] = [];
  for (const f of facts) {
    const course = { course: f.course_name };
    if (f.replaces_certificate_id) {
      // the reissue audit entry tells this one
    } else if (f.import_id && f.imported_at) {
      events.push({
        certificateId: f.id,
        at: iso(f.imported_at)!,
        action: 'import',
        label: `Importado (${f.file_name})`,
        by: f.imported_by,
        details: course,
        link: { kind: 'import', id: f.import_id },
      });
    } else {
      events.push({ certificateId: f.id, at: iso(f.created_at)!, action: 'create', label: 'Criado', by: f.created_by, details: course, link: null });
    }
    if (f.batch_id && f.batch_at) {
      events.push({
        certificateId: f.id,
        at: iso(f.batch_at)!,
        action: 'batch',
        label: `Enviado para assinatura (lote #${f.batch_number})`,
        by: f.batch_by,
        details: course,
        link: { kind: 'batch', id: f.batch_id },
      });
    }
    if (f.signed_at) {
      events.push({
        certificateId: f.id,
        at: iso(f.signed_at)!,
        action: 'signed',
        label: f.batch_number ? `Assinado (lote #${f.batch_number})` : 'Assinado',
        by: null,
        details: course,
        link: f.batch_id ? { kind: 'batch', id: f.batch_id } : null,
      });
    }
  }
  const courseOf = new Map(facts.map((f) => [f.id, f.course_name]));
  for (const a of audits) {
    const details = typeof a.details === 'string' ? (JSON.parse(a.details) as Record<string, unknown>) : a.details;
    const other = (details.replaces ?? details.replacedBy) as string | undefined;
    events.push({
      certificateId: a.entity_id,
      at: iso(a.created_at)!,
      action: a.action,
      label: actionLabel(a.action, details),
      by: a.by,
      details: { ...details, course: courseOf.get(a.entity_id) },
      link: other ? { kind: 'certificate', id: other } : null,
    });
  }
  return events.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
}

async function summaryRow(db: Db, id: string): Promise<SummaryRow> {
  const [row] = await db.query<SummaryRow>(`${SELECT} and v.id = $1`, [id]);
  if (!row) throw new UserError('certificado não encontrado', 404, 'not_found');
  return row;
}

export async function getCertificate(db: Db, id: string): Promise<CertificateDetail> {
  const row = await summaryRow(db, id);
  const [extra] = await db.query<{
    source_data: Record<string, unknown> | string;
    printed_name: string | null;
    printed_course: string | null;
    printed_hours: number | null;
    printed_date: string | null;
    printed_variables: Record<string, unknown> | string | null;
    template_version_id: string | null;
    template_id: string | null;
    template_name: string | null;
    template_version: number | null;
    import_id: string | null;
    file_name: string | null;
    imported_at: Date | string | null;
    imported_by: string | null;
    canceled_at: Date | string | null;
    canceled_by: string | null;
    cancel_reason: string | null;
    signed_path: string | null;
    created_by: string | null;
    updated_at: Date | string;
  }>(
    `select c.source_data, c.printed_name, c.printed_course, c.printed_hours::float8 as printed_hours, c.printed_date,
            c.printed_variables, c.template_version_id, tv.template_id, t.name as template_name, tv.version_number as template_version,
            i.id as import_id, i.file_name, i.created_at as imported_at, ip.full_name as imported_by,
            c.canceled_at, xp.full_name as canceled_by, c.cancel_reason, c.signed_path,
            cp.full_name as created_by, c.updated_at
       from public.certificates c
       left join public.template_versions tv on tv.id = c.template_version_id
       left join public.templates t on t.id = tv.template_id
       left join public.imports i on i.id = c.import_id
       left join public.profiles ip on ip.id = i.imported_by
       left join public.profiles xp on xp.id = c.canceled_by
       left join public.profiles cp on cp.id = c.created_by
      where c.id = $1`,
    [id]
  );
  const parse = <T>(v: T | string | null): T | null => (typeof v === 'string' ? (JSON.parse(v) as T) : v);
  return {
    ...summary(row),
    sourceData: parse(extra.source_data) ?? {},
    printed: extra.printed_name
      ? {
          name: extra.printed_name,
          course: extra.printed_course ?? '',
          hours: Number(extra.printed_hours),
          date: extra.printed_date ?? '',
          variables: parse(extra.printed_variables),
        }
      : null,
    templateVersion:
      extra.template_version_id && extra.template_id
        ? {
            id: extra.template_version_id,
            templateId: extra.template_id,
            templateName: extra.template_name ?? '',
            version: Number(extra.template_version),
          }
        : null,
    import:
      extra.import_id && extra.imported_at
        ? { id: extra.import_id, fileName: extra.file_name ?? '', createdAt: iso(extra.imported_at)!, by: extra.imported_by }
        : null,
    cancel: extra.canceled_at ? { at: iso(extra.canceled_at)!, by: extra.canceled_by, reason: extra.cancel_reason } : null,
    signed: extra.signed_path !== null,
    createdBy: extra.created_by,
    updatedAt: iso(extra.updated_at)!,
    history: (await certificateEvents(db, [id])).map(({ certificateId: _, ...event }) => event),
  };
}

// ---------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------

interface LockedCertificate {
  id: string;
  status: CertificateStatus;
  student_id: string;
  course_id: string;
  edition_id: string;
  import_id: string | null;
  completion_date: string;
  hours_override: number | null;
  source_data: unknown;
  verification_code: string;
  hidden: boolean;
}

async function lockCertificate(tx: Db, id: string): Promise<LockedCertificate> {
  const [row] = await tx.query<LockedCertificate>(
    `select c.id, c.status, c.student_id, c.course_id, c.edition_id, c.import_id, c.completion_date::text as completion_date,
            c.hours_override::float8 as hours_override, c.source_data, c.verification_code,
            (s.deleted_at is not null or co.deleted_at is not null or e.deleted_at is not null) as hidden
       from public.certificates c
       join public.students s on s.id = c.student_id
       join public.courses co on co.id = c.course_id
       join public.editions e on e.id = c.edition_id
      where c.id = $1
      for update of c`,
    [id]
  );
  if (!row || row.hidden) throw new UserError('certificado não encontrado', 404, 'not_found');
  return row;
}

function readReason(body: unknown): string {
  const reason = new Input(body).longText('reason', 'o motivo', { max: 500 });
  if (!reason || reason.length < 3) throw new UserError('informe o motivo (pelo menos 3 caracteres)', 422, 'invalid_field');
  return reason;
}

/** Who may cancel (or reissue) a certificate in this status. */
function checkCancelable(user: AuthUser, cert: LockedCertificate, what: 'cancelar' | 'emitir a segunda via'): void {
  if (cert.status === 'canceled') throw new UserError('o certificado já está cancelado', 409, 'already_canceled');
  if (cert.status === 'in_signing') {
    throw new UserError(
      `o certificado está num lote aguardando assinatura: espere o retorno assinado ou cancele o lote para ${what}`,
      409,
      'in_signing'
    );
  }
  if (cert.status === 'signed') assertOwner(user, `só o owner pode ${what} um certificado assinado`);
}

/** Corrects a pending certificate: hoursOverride (null = course default) and completionDate. */
export async function updateCertificate(db: Db, user: AuthUser, id: string, body: unknown): Promise<CertificateDetail> {
  const input = new Input(body);
  return db.tx(async (tx) => {
    const cert = await lockCertificate(tx, id);
    if (cert.status !== 'pending') {
      throw new UserError(
        'só certificados pendentes podem ser corrigidos; para os outros, emita a segunda via',
        409,
        'not_pending'
      );
    }
    const sets: string[] = [];
    const params: unknown[] = [id];
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (input.has('hoursOverride')) {
      let hours = input.number('hoursOverride', 'a carga horária', { min: 0, exclusiveMin: true, max: 9999.99 });
      const [{ default_hours }] = await tx.query<{ default_hours: number }>(
        'select default_hours::float8 as default_hours from public.courses where id = $1',
        [cert.course_id]
      );
      if (hours !== null && hours === Number(default_hours)) hours = null; // same as the default = no override
      const before = cert.hours_override === null ? null : Number(cert.hours_override);
      if (hours !== before) {
        params.push(hours);
        sets.push(`hours_override = $${params.length}`);
        changes.hoursOverride = { from: before, to: hours };
      }
    }
    if (input.has('completionDate')) {
      const date = input.date('completionDate', 'a data de conclusão', { required: true })!;
      if (date > new Date().toISOString().slice(0, 10)) {
        throw new UserError('a data de conclusão não pode estar no futuro', 422, 'invalid_field');
      }
      if (date !== cert.completion_date) {
        params.push(date);
        sets.push(`completion_date = $${params.length}::date`);
        changes.completionDate = { from: cert.completion_date, to: date };
      }
    }
    if (sets.length > 0) {
      await tx.query(`update public.certificates set ${sets.join(', ')} where id = $1`, params);
      await audit(tx, user, 'certificate.update', 'certificate', id, changes);
    }
    return getCertificate(tx, id);
  });
}

export async function cancelCertificate(db: Db, user: AuthUser, id: string, body: unknown): Promise<CertificateDetail> {
  const reason = readReason(body);
  return db.tx(async (tx) => {
    const cert = await lockCertificate(tx, id);
    checkCancelable(user, cert, 'cancelar');
    await tx.query(
      `update public.certificates set status = 'canceled', canceled_at = now(), canceled_by = $2, cancel_reason = $3 where id = $1`,
      [id, user.id, reason]
    );
    await audit(tx, user, 'certificate.cancel', 'certificate', id, { from: cert.status, reason, code: cert.verification_code });
    return getCertificate(tx, id);
  });
}

/**
 * Second copy: cancels the certificate and creates a new pending one in
 * the same edition, with the same data (completion date, hours, source
 * row), pointing to the old one. The new one gets its own verification
 * code; the registration number comes when it enters a batch.
 */
export async function reissueCertificate(db: Db, user: AuthUser, id: string, body: unknown): Promise<CertificateDetail> {
  const reason = readReason(body);
  return db.tx(async (tx) => {
    const cert = await lockCertificate(tx, id);
    checkCancelable(user, cert, 'emitir a segunda via');
    await tx.query(
      `update public.certificates set status = 'canceled', canceled_at = now(), canceled_by = $2, cancel_reason = $3 where id = $1`,
      [id, user.id, `Segunda via: ${reason}`]
    );
    const [created] = await tx.query<{ id: string; verification_code: string }>(
      `insert into public.certificates
         (student_id, course_id, edition_id, import_id, completion_date, source_data, hours_override,
          replaces_certificate_id, created_by)
       select student_id, course_id, edition_id, import_id, completion_date, source_data, hours_override, id, $2
         from public.certificates where id = $1
       returning id, verification_code`,
      [id, user.id]
    );
    await audit(tx, user, 'certificate.reissue', 'certificate', id, {
      from: cert.status,
      reason,
      replacedBy: created.id,
      code: cert.verification_code,
    });
    await audit(tx, user, 'certificate.reissue', 'certificate', created.id, {
      reason,
      replaces: id,
      code: created.verification_code,
    });
    return getCertificate(tx, created.id);
  });
}

const LINK_SECONDS = 15 * 60;

/** Download link of the signed PDF. */
export async function certificateDownload(db: Db, store: FileStore, id: string) {
  const [row] = await db.query<{ signed_path: string | null; printed_name: string | null; printed_course: string | null; hidden: boolean; status: CertificateStatus }>(
    `select v.status, v.signed_path, v.printed_name, v.printed_course, v.hidden_by_deletion as hidden
       from public.certificates_overview v where v.id = $1`,
    [id]
  );
  if (!row || row.hidden) throw new UserError('certificado não encontrado', 404, 'not_found');
  if (row.status === 'canceled') throw new UserError('o certificado foi cancelado e não pode ser baixado', 409, 'canceled');
  if (!row.signed_path) throw new UserError('o certificado ainda não foi assinado', 409, 'not_signed');
  let fileName: string;
  try {
    fileName = `${sanitizeFilename(row.printed_name ?? '')}-${sanitizeFilename(row.printed_course ?? '')}.pdf`;
  } catch {
    fileName = `certificado-${id}.pdf`;
  }
  return { url: await store.signedUrl(row.signed_path, LINK_SECONDS, fileName), fileName, size: 0 };
}
