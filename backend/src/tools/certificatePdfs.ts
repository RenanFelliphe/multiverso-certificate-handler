// tools/certificatePdfs.ts
// Certificates of the database as PDFs for the tools (plan F6 and C8):
// the generator, the merge tool and the bulk download.
//
//   selection  explicit ids (checkboxes) or the same filters as the
//              "Certificados" list (GET /api/certificates); canceled ones
//              are never included. Names `Curso/Edição/Aluno-Curso.pdf`.
//   render     signed → the final PDF from the `certificates` bucket;
//              in a batch → drawn from what the batch froze (template
//              version + printed_variables); pending → drawn with the
//              edition's current template. Not signed = not an official
//              document: the file name gets `-sem-assinatura`
//              (docs/ferramentas-pdf/design.md §4.1).
//
// The state is read again when each part runs: a certificate canceled (or
// signed) after the selection is reported, not silently drawn as before.

import { PDFDocument } from 'pdf-lib';
import { layoutDocument, type PageLayout, type TemplateDocument } from '@certificados/template-engine';
import { sanitizeFileName } from '@certificados/page-planner';
import { isUuid } from '../catalog/input';
import { CERTIFICATE_STATUSES, listCertificates, type CertificateStatus } from '../certificates/service';
import type { Db } from '../db';
import { UserError } from '../errors';
import type { FileStore } from '../fileStore';
import { PdfEmbeds, paintPages } from '../templates/pdfPainter';
import { prepareCertificate } from '../templates/render';
import type { ResourceLoader, TemplateResources } from '../templates/resources';
import { editionTemplates, versionDocuments } from '../templates/service';
import { certificatesData } from '../templates/systemValues';

/** Most certificates one generator / bulk download job takes. */
export const MAX_TOOL_CERTIFICATES = 2000;

export const UNSIGNED_SUFFIX = '-sem-assinatura';

export type CertificateOrder = 'name' | 'course' | 'manual';

/** A certificate chosen for a tool, with its place in the ZIP. */
export interface CertificateItem {
  id: string;
  studentName: string;
  courseName: string;
  editionName: string;
  /** Status when it was selected (the part reads it again). */
  status: CertificateStatus;
  /** `Curso/Edição/Aluno-Curso[-sem-assinatura].pdf`, unique in the job. */
  fileName: string;
}

export interface SelectionRequest {
  /** Checkbox selection, in the order the person arranged (order "manual"). */
  certificateIds?: unknown;
  /** Same filters as GET /api/certificates (course, edition, student, status, q, from, to, batch, import). */
  filters?: unknown;
}

const FILTER_FIELDS = ['q', 'course', 'edition', 'student', 'status', 'batch', 'import', 'from', 'to'] as const;

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

interface SelectedRow {
  id: string;
  status: CertificateStatus;
  student_name: string;
  course_name: string;
  edition_name: string;
  starts_on: Date | string;
  hidden: boolean;
}

const isoDay = (v: Date | string) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

async function rowsOf(db: Db, ids: string[]): Promise<Map<string, SelectedRow>> {
  if (ids.length === 0) return new Map();
  const rows = await db.query<SelectedRow>(
    `select v.id, v.status, v.student_name, v.course_name, v.edition_name, e.starts_on, v.hidden_by_deletion as hidden
       from public.certificates_overview v join public.editions e on e.id = v.edition_id
      where v.id = any($1::uuid[])`,
    [ids]
  );
  return new Map(rows.map((r) => [r.id, r]));
}

/** `base.pdf`, or `base (2).pdf`… — case-insensitive, unique in `taken`. */
function uniqueName(base: string, taken: Set<string>): string {
  let candidate = `${base}.pdf`;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${base} (${n}).pdf`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

export function certificateFileName(
  row: { studentName: string; courseName: string; editionName: string; signed: boolean },
  taken: Set<string>,
  { folders = true } = {}
): string {
  const course = sanitizeFileName(row.courseName, 'Curso');
  const edition = sanitizeFileName(row.editionName, 'Edição');
  const base = `${sanitizeFileName(row.studentName, 'Aluno')}-${course}${row.signed ? '' : UNSIGNED_SUFFIX}`;
  return uniqueName(folders ? `${course}/${edition}/${base}` : base, taken);
}

/**
 * The certificates a tool works on. Explicit ids must all exist (and not
 * be canceled); filters go through the same query as the list screen.
 * `signedOnly` (bulk download) keeps only the signed ones.
 */
export async function selectCertificates(
  db: Db,
  request: SelectionRequest,
  { order = 'course', signedOnly = false, limit = MAX_TOOL_CERTIFICATES }: { order?: CertificateOrder; signedOnly?: boolean; limit?: number } = {}
): Promise<CertificateItem[]> {
  let ids: string[];
  if (request.certificateIds !== undefined) {
    if (!Array.isArray(request.certificateIds) || request.certificateIds.length === 0) {
      throw new UserError('selecione pelo menos um certificado', 422, 'invalid_field');
    }
    if (!request.certificateIds.every(isUuid)) throw new UserError('seleção de certificados inválida', 422, 'invalid_field');
    ids = [...new Set(request.certificateIds as string[])];
    if (ids.length > limit) throw new UserError(`selecione no máximo ${limit} certificados de uma vez`, 422, 'too_many');
  } else {
    const raw = (request.filters ?? {}) as Record<string, unknown>;
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new UserError('filtros inválidos', 422, 'invalid_field');
    const query: Record<string, unknown> = {};
    for (const field of FILTER_FIELDS) if (typeof raw[field] === 'string' && raw[field]) query[field] = raw[field];
    if (Object.keys(query).filter((k) => k !== 'status').length === 0) {
      throw new UserError('escolha pelo menos um filtro (curso, edição, aluno, período…) ou selecione os certificados', 422, 'no_filter');
    }
    const asked = String(query.status ?? '')
      .split(',')
      .filter((s) => s && s !== 'canceled' && (CERTIFICATE_STATUSES as readonly string[]).includes(s));
    query.status = signedOnly ? 'signed' : (asked.length ? asked : ['pending', 'in_signing', 'signed']).join(',');
    ids = [];
    for (let page = 1; ; page++) {
      const found = await listCertificates(db, { ...query, page: String(page), pageSize: '500' });
      ids.push(...found.items.map((c) => c.id));
      if (ids.length > limit) {
        throw new UserError(`os filtros trazem ${found.total} certificados; o limite é ${limit} por vez — refine os filtros`, 422, 'too_many');
      }
      if (found.items.length < 500) break;
    }
    if (ids.length === 0) {
      throw new UserError(signedOnly ? 'nenhum certificado assinado com esses filtros' : 'nenhum certificado com esses filtros', 422, 'empty_selection');
    }
  }

  const rows = await rowsOf(db, ids);
  const missing = ids.filter((id) => !rows.get(id) || rows.get(id)!.hidden).length;
  if (missing > 0) throw new UserError(`${missing} certificado(s) da seleção não existem mais; atualize a lista`, 409, 'stale_selection');
  const canceled = ids.filter((id) => rows.get(id)!.status === 'canceled').length;
  if (canceled > 0) throw new UserError(`${canceled} certificado(s) da seleção estão cancelados e não podem ser gerados`, 422, 'canceled');
  if (signedOnly) {
    const unsigned = ids.filter((id) => rows.get(id)!.status !== 'signed').length;
    if (unsigned > 0) throw new UserError(`${unsigned} certificado(s) da seleção ainda não foram assinados`, 422, 'not_signed');
  }

  let ordered = ids.map((id) => rows.get(id)!);
  if (order !== 'manual') {
    ordered = [...ordered].sort((a, b) =>
      order === 'name'
        ? collator.compare(a.student_name, b.student_name) || collator.compare(a.course_name, b.course_name)
        : collator.compare(a.course_name, b.course_name) ||
          isoDay(a.starts_on).localeCompare(isoDay(b.starts_on)) ||
          collator.compare(a.edition_name, b.edition_name) ||
          collator.compare(a.student_name, b.student_name)
    );
  }
  const taken = new Set<string>();
  return ordered.map((r) => ({
    id: r.id,
    studentName: r.student_name,
    courseName: r.course_name,
    editionName: r.edition_name,
    status: r.status,
    fileName: certificateFileName(
      { studentName: r.student_name, courseName: r.course_name, editionName: r.edition_name, signed: r.status === 'signed' },
      taken
    ),
  }));
}

// ---------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------

export interface CertificatePdfDeps {
  db: Db;
  /** Bucket `certificates` (signed PDFs). */
  certificateFiles: FileStore;
  resources: ResourceLoader;
}

/** One certificate, ready to go into a PDF. */
export type LoadedCertificate =
  | { id: string; kind: 'signed'; bytes: Uint8Array }
  | { id: string; kind: 'drawn'; versionId: string; pages: PageLayout[]; resources: TemplateResources }
  | { id: string; kind: 'problem'; reason: string };

interface StateRow {
  id: string;
  status: CertificateStatus;
  edition_id: string;
  signed_path: string | null;
  template_version_id: string | null;
  printed_variables: Record<string, string> | string | null;
  hidden: boolean;
}

/**
 * Loads certificates as PDFs (signed) or page layouts (not signed).
 * Template documents and their fonts/images are cached for the life of
 * the handler, like the batch generation does.
 */
export function certificateRenderer(deps: CertificatePdfDeps) {
  const { db, certificateFiles, resources } = deps;
  const documents = new Map<string, TemplateDocument>();
  const loaded = new Map<string, Promise<TemplateResources>>();

  function resourcesOf(versionId: string, doc: TemplateDocument): Promise<TemplateResources> {
    let found = loaded.get(versionId);
    if (!found) {
      found = resources.load(doc);
      found.catch(() => loaded.delete(versionId));
      loaded.set(versionId, found);
    }
    return found;
  }

  async function load(ids: string[]): Promise<Map<string, LoadedCertificate>> {
    const out = new Map<string, LoadedCertificate>();
    if (ids.length === 0) return out;
    const rows = await db.query<StateRow>(
      `select v.id, v.status, v.edition_id, v.signed_path, v.template_version_id, v.printed_variables,
              v.hidden_by_deletion as hidden
         from public.certificates_overview v where v.id = any($1::uuid[])`,
      [ids]
    );
    const byId = new Map(rows.map((r) => [r.id, r]));

    // Not signed and not in a batch: the edition's current template and the current data.
    const pending = rows.filter((r) => !r.hidden && r.status === 'pending');
    const templates = await editionTemplates(db, [...new Set(pending.map((r) => r.edition_id))]);
    const data = await certificatesData(db, pending.map((r) => r.id));
    // In a batch: the frozen version.
    const frozen = rows.filter((r) => !r.hidden && r.status === 'in_signing' && r.template_version_id);
    const missingDocs = [...new Set(frozen.map((r) => r.template_version_id!))].filter((v) => !documents.has(v));
    if (missingDocs.length > 0) for (const [id, doc] of await versionDocuments(db, missingDocs)) documents.set(id, doc);

    for (const id of ids) {
      const row = byId.get(id);
      const problem = (reason: string) => out.set(id, { id, kind: 'problem', reason });
      if (!row || row.hidden) {
        problem('o certificado não existe mais (aluno, curso ou edição excluídos?)');
        continue;
      }
      try {
        if (row.status === 'canceled') {
          problem('o certificado foi cancelado depois da seleção');
        } else if (row.status === 'signed') {
          if (!row.signed_path) problem('o certificado está assinado, mas o PDF assinado não foi encontrado');
          else out.set(id, { id, kind: 'signed', bytes: await certificateFiles.get(row.signed_path) });
        } else if (row.status === 'in_signing') {
          const doc = row.template_version_id ? documents.get(row.template_version_id) : undefined;
          if (!doc || !row.template_version_id) {
            problem('a versão do template do lote não foi encontrada');
            continue;
          }
          const res = await resourcesOf(row.template_version_id, doc);
          const values = typeof row.printed_variables === 'string' ? JSON.parse(row.printed_variables) : row.printed_variables;
          const layout = layoutDocument(doc, { fonts: res.fonts, values: values ?? {}, assets: res.assets });
          out.set(id, { id, kind: 'drawn', versionId: row.template_version_id, pages: layout.pages, resources: res });
        } else {
          const template = templates.get(row.edition_id);
          const cert = data.get(id);
          if (!template) {
            problem('o curso não tem template: escolha um na página do curso');
          } else if (!template.version) {
            problem(`o template "${template.templateName}" nunca foi publicado`);
          } else if (!cert) {
            problem('dados do certificado não encontrados');
          } else {
            const res = await resourcesOf(template.version.id, template.version.document);
            // Before the batch there is no registration number: an unofficial
            // copy says so instead of leaving the field empty.
            const system = { ...cert.system, numero_registro: cert.system.numero_registro ?? 'sem registro' };
            const prepared = prepareCertificate(template.version.document, res, { system, row: cert.row });
            if (prepared.problems.length > 0) problem(prepared.problems.join('; '));
            else out.set(id, { id, kind: 'drawn', versionId: template.version.id, pages: prepared.layout.pages, resources: res });
          }
        }
      } catch (err) {
        problem((err as Error).message);
      }
    }
    return out;
  }

  return { load };
}

export type CertificateRenderer = ReturnType<typeof certificateRenderer>;

/**
 * Writes loaded certificates into one PDF, in order: signed ones copied
 * page by page, the others painted (fonts and images embedded once per
 * template version). Problems are skipped (the caller reports them).
 */
export async function certificatesPdf(certificates: LoadedCertificate[]): Promise<{ bytes: Uint8Array; pages: number } | null> {
  const printable = certificates.filter((c) => c.kind !== 'problem');
  if (printable.length === 0) return null;
  const pdf = await PDFDocument.create();
  pdf.setProducer('Certificados Multiverso');
  pdf.setCreator('Certificados Multiverso');
  const embeds = new Map<string, PdfEmbeds>();
  for (const cert of printable) {
    if (cert.kind === 'signed') {
      const source = await PDFDocument.load(cert.bytes, { ignoreEncryption: true });
      for (const page of await pdf.copyPages(source, source.getPageIndices())) pdf.addPage(page);
    } else if (cert.kind === 'drawn') {
      let embed = embeds.get(cert.versionId);
      if (!embed) {
        embed = new PdfEmbeds(pdf, cert.resources);
        embeds.set(cert.versionId, embed);
      }
      await paintPages(embed, cert.pages);
    }
  }
  return { bytes: await pdf.save(), pages: pdf.getPageCount() };
}

/** One certificate as its own PDF (ZIP entries). */
export async function certificatePdf(cert: LoadedCertificate): Promise<Uint8Array | null> {
  if (cert.kind === 'signed') return cert.bytes;
  return (await certificatesPdf([cert]))?.bytes ?? null;
}
