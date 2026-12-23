// templates/service.ts
// Templates, drafts and versions (docs/templates/design.md §11):
//
//   - editing changes only the draft; every save bumps `draft_revision`.
//     A save based on an older revision is a conflict (409) unless the
//     person chooses to overwrite (`force`);
//   - publishing validates the draft (§9.4) and creates version n+1;
//     courses always issue with the latest published version;
//   - restoring copies an old version into the draft;
//   - duplicating creates an independent template (optionally linked to a
//     course);
//   - templates in use are never deleted, only archived.
//
// Admin and owner can do everything here (§13). Publish, restore,
// duplicate, archive and course/edition links go to the audit log.

import {
  checkVariables,
  exampleSystemValues,
  fontsUsed,
  layoutDocument,
  longSystemValues,
  parseDocument,
  placedVariables,
  resolveVariables,
  TEMPLATE_SCHEMA_VERSION,
  usedVariables,
  type TemplateDocument,
} from '@certificados/template-engine';
import type { AuthUser } from '../auth';
import { audit } from '../audit';
import type { Db } from '../db';
import { UserError } from '../errors';
import { Input, isUuid } from '../catalog/input';
import { VARIANT_COLUMNS, type ResourceLoader } from './resources';

const iso = (v: Date | string | null) => (v === null ? null : v instanceof Date ? v.toISOString() : String(v));

export function blankDocument(): TemplateDocument {
  const parsed = parseDocument({
    schemaVersion: TEMPLATE_SCHEMA_VERSION,
    pageSize: 'A4_LANDSCAPE',
    pages: [{ id: 'p1', name: 'Página 1', elements: [] }],
  });
  if (!parsed.ok) throw new Error('documento em branco inválido');
  return parsed.document;
}

/** Validates a document sent by the client (422 with the list of problems). */
export function documentFrom(input: unknown): TemplateDocument {
  const parsed = parseDocument(input);
  if (!parsed.ok) {
    const detail = parsed.problems.slice(0, 5).map((p) => (p.path ? `${p.path}: ${p.message}` : p.message));
    throw new UserError(`documento inválido — ${detail.join('; ')}`, 422, 'invalid_document');
  }
  return parsed.document;
}

// ---------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------

export interface CourseRef {
  id: string;
  name: string;
}

export interface TemplateSummary {
  id: string;
  name: string;
  description: string | null;
  archived: boolean;
  currentVersion: { id: string; number: number; publishedAt: string } | null;
  /** The draft differs from the published version (or was never published). */
  unpublishedChanges: boolean;
  draftRevision: number;
  draftUpdatedAt: string;
  courses: CourseRef[];
  editions: number;
  createdAt: string;
}

export interface TemplateDetail extends TemplateSummary {
  draft: TemplateDocument;
  draftUpdatedBy: string | null;
  versions: number;
}

interface TemplateRow {
  id: string;
  name: string;
  description: string | null;
  archived_at: Date | string | null;
  current_version_id: string | null;
  current_number: number | null;
  current_published_at: Date | string | null;
  unpublished: boolean;
  draft_revision: number;
  draft_updated_at: Date | string;
  draft_updated_by_name: string | null;
  draft_document: TemplateDocument;
  courses: CourseRef[] | null;
  editions: number;
  versions: number;
  created_at: Date | string;
}

const SELECT = `
  select t.id, t.name, t.description, t.archived_at, t.current_version_id,
         v.version_number as current_number, v.created_at as current_published_at,
         (v.id is null or v.document is distinct from t.draft_document) as unpublished,
         t.draft_revision, t.draft_updated_at, p.full_name as draft_updated_by_name, t.draft_document,
         (select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
            from public.courses c where c.template_id = t.id and c.deleted_at is null) as courses,
         (select count(*)::int from public.editions e where e.template_id = t.id and e.deleted_at is null) as editions,
         (select count(*)::int from public.template_versions tv where tv.template_id = t.id) as versions,
         t.created_at
    from public.templates t
    left join public.template_versions v on v.id = t.current_version_id
    left join public.profiles p on p.id = t.draft_updated_by`;

function summary(row: TemplateRow): TemplateSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    archived: row.archived_at !== null,
    currentVersion: row.current_version_id
      ? { id: row.current_version_id, number: row.current_number!, publishedAt: iso(row.current_published_at)! }
      : null,
    unpublishedChanges: row.unpublished,
    draftRevision: row.draft_revision,
    draftUpdatedAt: iso(row.draft_updated_at)!,
    courses: row.courses ?? [],
    editions: row.editions,
    createdAt: iso(row.created_at)!,
  };
}

export async function listTemplates(db: Db, query: Record<string, unknown>): Promise<TemplateSummary[]> {
  const archived = query.archived === '1' || query.archived === 'true';
  const rows = await db.query<TemplateRow>(
    `${SELECT} where (t.archived_at is not null) = $1 order by lower(t.name)`,
    [archived]
  );
  return rows.map(summary);
}

async function row(db: Db, id: string): Promise<TemplateRow> {
  const [found] = await db.query<TemplateRow>(`${SELECT} where t.id = $1`, [id]);
  if (!found) throw new UserError('template não encontrado', 404, 'not_found');
  return found;
}

export async function getTemplate(db: Db, id: string): Promise<TemplateDetail> {
  const found = await row(db, id);
  return { ...summary(found), draft: found.draft_document, draftUpdatedBy: found.draft_updated_by_name, versions: found.versions };
}

function assertNotArchived(found: TemplateRow): void {
  if (found.archived_at !== null) throw new UserError('o template está arquivado; desarquive para editar', 409, 'archived');
}

// ---------------------------------------------------------------------
// Create, save the draft
// ---------------------------------------------------------------------

async function linkCourse(tx: Db, user: AuthUser, courseId: string, templateId: string | null): Promise<void> {
  const [course] = await tx.query<{ id: string; name: string; template_id: string | null }>(
    'select id, name, template_id from public.courses where id = $1 and deleted_at is null',
    [courseId]
  );
  if (!course) throw new UserError('curso não encontrado', 404, 'not_found');
  if (course.template_id === templateId) return;
  await tx.query('update public.courses set template_id = $2 where id = $1', [courseId, templateId]);
  await audit(tx, user, 'course.set_template', 'course', courseId, { from: course.template_id, to: templateId });
}

export async function createTemplate(db: Db, user: AuthUser, body: unknown): Promise<TemplateDetail> {
  const input = new Input(body);
  const name = input.text('name', 'o nome do template', { required: true, max: 120 })!;
  const description = input.longText('description', 'a descrição', { max: 1000 });
  const document = input.has('document') ? documentFrom((body as Record<string, unknown>).document) : blankDocument();
  const courseId = input.has('courseId') ? (body as Record<string, unknown>).courseId : null;
  if (courseId !== null && !isUuid(courseId)) throw new UserError('curso não encontrado', 404, 'not_found');

  const id = await db.tx(async (tx) => {
    const [created] = await tx.query<{ id: string }>(
      `insert into public.templates (name, description, draft_document, draft_updated_by, created_by)
       values ($1, $2, $3::jsonb, $4, $4) returning id`,
      [name, description, JSON.stringify(document), user.id]
    );
    await audit(tx, user, 'template.create', 'template', created.id, { name });
    if (courseId) await linkCourse(tx, user, courseId, created.id);
    return created.id;
  });
  return getTemplate(db, id);
}

/**
 * PATCH: name, description and/or document. Saving a document requires
 * the revision it was based on (`revision`); `force: true` overwrites a
 * newer one (the person chose "overwrite" in the conflict notice).
 */
export async function updateTemplate(db: Db, user: AuthUser, id: string, body: unknown): Promise<TemplateDetail> {
  const input = new Input(body);
  const raw = (body ?? {}) as Record<string, unknown>;
  const found = await row(db, id);
  assertNotArchived(found);

  await db.tx(async (tx) => {
    if (input.has('name') || input.has('description')) {
      const name = input.has('name') ? input.text('name', 'o nome do template', { required: true, max: 120 }) : found.name;
      const description = input.has('description') ? input.longText('description', 'a descrição', { max: 1000 }) : found.description;
      await tx.query('update public.templates set name = $2, description = $3 where id = $1', [id, name, description]);
    }
    if (input.has('document')) {
      const document = documentFrom(raw.document);
      const force = raw.force === true;
      const revision = raw.revision;
      if (!force && !(typeof revision === 'number' && Number.isInteger(revision))) {
        throw new UserError('envie a revisão do rascunho que você editou ("revision")', 422, 'invalid_field');
      }
      const updated = await tx.query(
        `update public.templates
            set draft_document = $2::jsonb, draft_revision = draft_revision + 1,
                draft_updated_at = now(), draft_updated_by = $3
          where id = $1 and ($4 or draft_revision = $5)
          returning draft_revision`,
        [id, JSON.stringify(document), user.id, force, force ? 0 : revision]
      );
      if (updated.length === 0) {
        throw new UserError(
          'o rascunho foi alterado por outra pessoa depois que você abriu; recarregue ou salve por cima',
          409,
          'draft_conflict'
        );
      }
    }
  });
  return getTemplate(db, id);
}

// ---------------------------------------------------------------------
// Publish checks (design §9.4)
// ---------------------------------------------------------------------

export interface PublishCheck {
  /** Blocking: the template can't be published while any remains. */
  errors: string[];
  /** Shown in the publish summary (boxes that overflow with long names…). */
  warnings: string[];
  courses: CourseRef[];
}

export async function checkDocument(db: Db, resources: ResourceLoader, doc: TemplateDocument): Promise<Omit<PublishCheck, 'courses'>> {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!placedVariables(doc).has('nome')) {
    errors.push('o template precisa ter {nome} em algum texto (é usado para conferir o PDF assinado)');
  }
  for (const issue of checkVariables(doc)) errors.push(issue.message);

  // Fonts: the family must exist and have every variant the texts use.
  const refs = fontsUsed(doc);
  const families = [...new Set(refs.map((r) => r.family.toLowerCase()))];
  const rows = families.length
    ? await db.query<Record<string, string | boolean | null>>(
        `select family, active, regular_path, bold_path, italic_path, bold_italic_path
           from public.fonts where lower(family) = any($1::text[])`,
        [families]
      )
    : [];
  const byFamily = new Map(rows.map((r) => [String(r.family).toLowerCase(), r]));
  const LABELS = { regular: 'regular', bold: 'negrito', italic: 'itálico', boldItalic: 'negrito itálico' } as const;
  for (const ref of refs) {
    const font = byFamily.get(ref.family.toLowerCase());
    if (!font) errors.push(`a fonte "${ref.family}" não está cadastrada`);
    else if (!font[VARIANT_COLUMNS[ref.variant]]) errors.push(`a fonte "${ref.family}" não tem a variação ${LABELS[ref.variant]}`);
  }
  for (const font of byFamily.values()) {
    if (font.active === false) warnings.push(`a fonte "${font.family}" está desativada`);
  }
  if (errors.length > 0) return { errors: [...new Set(errors)], warnings };

  const loaded = await resources.load(doc);
  const custom = new Map(doc.variables.map((v) => [v.name, v]));
  const sampleRow: Record<string, string> = {};
  for (const name of usedVariables(doc)) {
    const v = custom.get(name);
    if (v?.source.kind === 'column') sampleRow[v.source.column] = v.label || `Exemplo de ${v.name}`;
  }

  const seen = new Set<string>();
  for (const [label, system] of [
    ['com os dados de exemplo', exampleSystemValues()],
    ['com nome e curso longos', longSystemValues()],
  ] as const) {
    const { values } = resolveVariables(doc, { system, row: sampleRow });
    const layout = layoutDocument(doc, { fonts: loaded.fonts, values, assets: loaded.assets });
    for (const w of layout.warnings) {
      const where = doc.pages.length > 1 ? ` (página ${w.pageIndex + 1})` : '';
      if (w.code === 'missing_asset') errors.push(`${w.elementName}${where}: ${w.message}`);
      else if (w.code === 'overflow') {
        const key = `${w.elementId}`;
        if (!seen.has(key)) warnings.push(`${w.elementName}${where}: ${label}, ${w.message}`);
        seen.add(key);
      }
    }
  }
  return { errors: [...new Set(errors)], warnings };
}

export async function checkTemplate(db: Db, resources: ResourceLoader, id: string): Promise<PublishCheck> {
  const found = await row(db, id);
  return { ...(await checkDocument(db, resources, found.draft_document)), courses: found.courses ?? [] };
}

export class PublishBlocked extends UserError {
  constructor(readonly problems: string[]) {
    super('o template não pode ser publicado: ' + problems.join('; '), 422, 'publish_blocked');
  }
}

export interface VersionView {
  id: string;
  number: number;
  pageSize: string;
  pageCount: number;
  notes: string | null;
  createdAt: string;
  createdBy: string | null;
  current: boolean;
}

interface VersionRow {
  id: string;
  version_number: number;
  page_size: string;
  page_count: number;
  notes: string | null;
  created_at: Date | string;
  created_by_name: string | null;
  current: boolean;
  document?: TemplateDocument;
}

const versionView = (v: VersionRow): VersionView => ({
  id: v.id,
  number: v.version_number,
  pageSize: v.page_size,
  pageCount: v.page_count,
  notes: v.notes,
  createdAt: iso(v.created_at)!,
  createdBy: v.created_by_name,
  current: v.current,
});

/** Publishes the draft as version n+1. `revision` (optional) = publish exactly what the person sees. */
export async function publishTemplate(
  db: Db,
  resources: ResourceLoader,
  user: AuthUser,
  id: string,
  body: unknown
): Promise<{ version: VersionView; warnings: string[] }> {
  const raw = (body ?? {}) as Record<string, unknown>;
  const notes = new Input(body).longText('notes', 'a nota da versão', { max: 1000 });
  const found = await row(db, id);
  assertNotArchived(found);
  if (raw.revision !== undefined && raw.revision !== found.draft_revision) {
    throw new UserError('o rascunho mudou desde que você abriu; recarregue antes de publicar', 409, 'draft_conflict');
  }
  const doc = documentFrom(found.draft_document);
  const { errors, warnings } = await checkDocument(db, resources, doc);
  if (errors.length > 0) throw new PublishBlocked(errors);

  const versionId = await db.tx(async (tx) => {
    const [version] = await tx.query<{ id: string; version_number: number }>(
      `insert into public.template_versions (template_id, version_number, document, page_size, page_count, notes, created_by)
       values ($1, 1, $2::jsonb, $3, $4, $5, $6) returning id, version_number`,
      [id, JSON.stringify(doc), doc.pageSize, doc.pages.length, notes, user.id]
    );
    await tx.query('update public.templates set current_version_id = $2 where id = $1', [id, version.id]);
    await audit(tx, user, 'template.publish', 'template', id, {
      version: version.version_number,
      versionId: version.id,
      courses: (found.courses ?? []).map((c) => c.id),
      warnings,
    });
    return version.id;
  });
  const [version] = await listVersionRows(db, id, versionId);
  return { version: versionView(version), warnings };
}

async function listVersionRows(db: Db, templateId: string, versionId?: string, withDocument = false): Promise<VersionRow[]> {
  return db.query<VersionRow>(
    `select v.id, v.version_number, v.page_size, v.page_count, v.notes, v.created_at, p.full_name as created_by_name,
            (t.current_version_id = v.id) as current ${withDocument ? ', v.document' : ''}
       from public.template_versions v
       join public.templates t on t.id = v.template_id
       left join public.profiles p on p.id = v.created_by
      where v.template_id = $1 and ($2::uuid is null or v.id = $2::uuid)
      order by v.version_number desc`,
    [templateId, versionId ?? null]
  );
}

export async function listVersions(db: Db, id: string): Promise<VersionView[]> {
  await row(db, id);
  return (await listVersionRows(db, id)).map(versionView);
}

export async function getVersion(db: Db, id: string, versionId: string): Promise<VersionView & { document: TemplateDocument }> {
  const [version] = await listVersionRows(db, id, versionId, true);
  if (!version) throw new UserError('versão não encontrada', 404, 'not_found');
  return { ...versionView(version), document: version.document! };
}

/** Copies a version into the draft (a new draft revision; nothing is published). */
export async function restoreVersion(db: Db, user: AuthUser, id: string, versionId: string): Promise<TemplateDetail> {
  const found = await row(db, id);
  assertNotArchived(found);
  const version = await getVersion(db, id, versionId);
  await db.tx(async (tx) => {
    await tx.query(
      `update public.templates
          set draft_document = $2::jsonb, draft_revision = draft_revision + 1, draft_updated_at = now(), draft_updated_by = $3
        where id = $1`,
      [id, JSON.stringify(version.document), user.id]
    );
    await audit(tx, user, 'template.restore', 'template', id, { version: version.number, versionId });
  });
  return getTemplate(db, id);
}

/** New independent template from the draft or from a version; optionally linked to a course. */
export async function duplicateTemplate(db: Db, user: AuthUser, id: string, body: unknown): Promise<TemplateDetail> {
  const raw = (body ?? {}) as Record<string, unknown>;
  const input = new Input(body);
  const found = await row(db, id);
  let document = found.draft_document;
  let fromLabel = 'rascunho';
  if (raw.versionId !== undefined && raw.versionId !== null) {
    if (!isUuid(raw.versionId)) throw new UserError('versão não encontrada', 404, 'not_found');
    const version = await getVersion(db, id, raw.versionId);
    document = version.document;
    fromLabel = `versão ${version.number}`;
  }
  const name = input.text('name', 'o nome do template', { max: 120 }) ?? `${found.name} (cópia)`;
  const created = await createTemplate(db, user, {
    name,
    description: found.description,
    document,
    ...(raw.courseId ? { courseId: raw.courseId } : {}),
  });
  await audit(db, user, 'template.duplicate', 'template', created.id, { from: id, source: fromLabel });
  return created;
}

export async function setArchived(db: Db, user: AuthUser, id: string, archived: boolean): Promise<TemplateDetail> {
  const found = await row(db, id);
  if ((found.archived_at !== null) !== archived) {
    await db.tx(async (tx) => {
      await tx.query(
        archived
          ? 'update public.templates set archived_at = now(), archived_by = $2 where id = $1'
          : 'update public.templates set archived_at = null, archived_by = null where id = $1',
        archived ? [id, user.id] : [id]
      );
      await audit(tx, user, archived ? 'template.archive' : 'template.unarchive', 'template', id, {
        courses: (found.courses ?? []).map((c) => c.id),
      });
    });
  }
  return getTemplate(db, id);
}

/**
 * Deletes the template for good, published or not (prisma/migrations/
 * 20261231130000_template_delete.sql): the draft and every version go;
 * courses and editions that used it are left without a template (they can't
 * issue until another is chosen); certificates printed with it keep their
 * text and signed PDF, only losing the link to the version.
 */
export async function deleteTemplate(db: Db, user: AuthUser, id: string): Promise<void> {
  const found = await row(db, id);
  await db.tx(async (tx) => {
    const [usage] = await tx.query<{ courses: string[] | null; editions: number; certificates: number; versions: number }>(
      `select (select array_agg(c.name order by c.name) from public.courses c where c.template_id = $1) as courses,
              (select count(*)::int from public.editions e where e.template_id = $1) as editions,
              (select count(*)::int from public.certificates c join public.template_versions v on v.id = c.template_version_id where v.template_id = $1) as certificates,
              (select count(*)::int from public.template_versions v where v.template_id = $1) as versions`,
      [id]
    );
    await tx.query('delete from public.templates where id = $1', [id]);
    await audit(tx, user, 'template.delete', 'template', id, {
      name: found.name,
      versions: usage.versions,
      courses: usage.courses ?? [],
      editions: usage.editions,
      certificates: usage.certificates,
    });
  });
}

// ---------------------------------------------------------------------
// Course and edition links
// ---------------------------------------------------------------------

async function linkableTemplate(db: Db, templateId: unknown): Promise<string | null> {
  if (templateId === null) return null;
  if (!isUuid(templateId)) throw new UserError('template não encontrado', 404, 'not_found');
  const found = await row(db, templateId);
  if (found.archived_at !== null) throw new UserError('o template está arquivado e não pode ser escolhido', 409, 'archived');
  return templateId;
}

/** PUT /api/courses/:id/template { templateId | null }. */
export async function setCourseTemplate(db: Db, user: AuthUser, courseId: string, body: unknown): Promise<{ templateId: string | null }> {
  const raw = (body ?? {}) as Record<string, unknown>;
  if (!('templateId' in raw)) throw new UserError('envie "templateId" (ou null para tirar)', 422, 'invalid_field');
  const templateId = await linkableTemplate(db, raw.templateId);
  await db.tx((tx) => linkCourse(tx, user, courseId, templateId));
  return { templateId };
}

/** PUT /api/editions/:id/template { templateId | null } — replaces the course's only in this edition. */
export async function setEditionTemplate(db: Db, user: AuthUser, editionId: string, body: unknown): Promise<{ templateId: string | null }> {
  const raw = (body ?? {}) as Record<string, unknown>;
  if (!('templateId' in raw)) throw new UserError('envie "templateId" (ou null para usar o do curso)', 422, 'invalid_field');
  const templateId = await linkableTemplate(db, raw.templateId);
  await db.tx(async (tx) => {
    const [edition] = await tx.query<{ template_id: string | null }>(
      'select template_id from public.editions where id = $1 and deleted_at is null',
      [editionId]
    );
    if (!edition) throw new UserError('edição não encontrada', 404, 'not_found');
    if (edition.template_id === templateId) return;
    await tx.query('update public.editions set template_id = $2 where id = $1', [editionId, templateId]);
    await audit(tx, user, 'edition.set_template', 'edition', editionId, { from: edition.template_id, to: templateId });
  });
  return { templateId };
}

export interface EffectiveTemplate {
  templateId: string;
  versionId: string;
  document: TemplateDocument;
}

/**
 * Template a certificate of the edition prints with (design §11): the
 * edition's, if set; otherwise the course's — always its latest
 * published version. null = can't issue (the import warns).
 */
export async function effectiveTemplate(db: Db, editionId: string): Promise<EffectiveTemplate | null> {
  const [found] = await db.query<{ template_id: string; version_id: string | null; document: TemplateDocument | null }>(
    `select t.id as template_id, t.current_version_id as version_id, v.document
       from public.editions e
       join public.courses c on c.id = e.course_id
       join public.templates t on t.id = coalesce(e.template_id, c.template_id)
       left join public.template_versions v on v.id = t.current_version_id
      where e.id = $1`,
    [editionId]
  );
  if (!found || !found.version_id || !found.document) return null;
  return { templateId: found.template_id, versionId: found.version_id, document: found.document };
}

export interface EditionTemplate {
  templateId: string;
  templateName: string;
  /** null = the template was never published: the edition can't issue. */
  version: { id: string; number: number; document: TemplateDocument } | null;
}

/**
 * Template of each edition (the edition's, or the course's), with its
 * latest published version. Editions whose course has no template are
 * left out of the map.
 */
export async function editionTemplates(db: Db, editionIds: string[]): Promise<Map<string, EditionTemplate>> {
  if (editionIds.length === 0) return new Map();
  const rows = await db.query<{
    edition_id: string;
    template_id: string;
    template_name: string;
    version_id: string | null;
    version_number: number | null;
    document: TemplateDocument | string | null;
  }>(
    `select e.id as edition_id, t.id as template_id, t.name as template_name,
            v.id as version_id, v.version_number, v.document
       from public.editions e
       join public.courses c on c.id = e.course_id
       join public.templates t on t.id = coalesce(e.template_id, c.template_id)
       left join public.template_versions v on v.id = t.current_version_id
      where e.id = any($1::uuid[])`,
    [[...new Set(editionIds)]]
  );
  return new Map(
    rows.map((r) => [
      r.edition_id,
      {
        templateId: r.template_id,
        templateName: r.template_name,
        version:
          r.version_id && r.document
            ? {
                id: r.version_id,
                number: r.version_number!,
                document: typeof r.document === 'string' ? (JSON.parse(r.document) as TemplateDocument) : r.document,
              }
            : null,
      },
    ])
  );
}

/** Documents of template versions, by id (versions are immutable). */
export async function versionDocuments(db: Db, versionIds: string[]): Promise<Map<string, TemplateDocument>> {
  const ids = [...new Set(versionIds)];
  if (ids.length === 0) return new Map();
  const rows = await db.query<{ id: string; document: TemplateDocument | string }>(
    'select id, document from public.template_versions where id = any($1::uuid[])',
    [ids]
  );
  return new Map(rows.map((r) => [r.id, typeof r.document === 'string' ? (JSON.parse(r.document) as TemplateDocument) : r.document]));
}
