// settings/auditLog.ts
// Configurações › Registro de ações (owner; plan B9): the audit log with
// filters — who, what (action or kind of item), which item, period (day in
// Brasília time) and free text in the details — newest first, paginated,
// plus the CSV/Excel export of the same filters.
//
// Each entry carries a label in Portuguese for its action, the current name
// of the item it touched (when it still exists) and what the front needs to
// link to it.

import { isoDate, isUuid, pagination, queryText } from '../catalog/input';
import type { Db } from '../db';
import { UserError } from '../errors';

export const TIME_ZONE = 'America/Sao_Paulo';

export const ACTION_LABELS: Record<string, string> = {
  'profile.update_name': 'Nome da conta alterado',
  'user.invite': 'Usuário convidado',
  'user.update_role': 'Nível de usuário alterado',
  'user.deactivate': 'Usuário desativado',
  'user.reactivate': 'Usuário reativado',

  'course.create': 'Curso criado',
  'course.update': 'Curso alterado',
  'course.update_hours': 'Carga padrão alterada',
  'course.activate': 'Curso ativado',
  'course.deactivate': 'Curso desativado',
  'course.set_template': 'Template do curso definido',
  'course.selection_rule': 'Regra de seleção alterada',
  'course.delete': 'Curso excluído',
  'course.restore': 'Curso restaurado',

  'edition.create': 'Edição criada',
  'edition.update': 'Edição alterada',
  'edition.close': 'Edição encerrada',
  'edition.reopen': 'Edição reaberta',
  'edition.set_template': 'Template da edição definido',
  'edition.report': 'Relatório da edição gerado',
  'edition.delete': 'Edição excluída',
  'edition.restore': 'Edição restaurada',

  'student.update': 'Aluno corrigido',
  'student.merge': 'Alunos mesclados',
  'student.merged_into': 'Aluno mesclado (removido)',
  'student.delete': 'Aluno excluído',
  'student.restore': 'Aluno restaurado',

  'course_source.create': 'Origem criada',
  'course_source.update': 'Origem alterada',
  'course_source.rename': 'Origem renomeada',
  'course_source.activate': 'Origem ativada',
  'course_source.deactivate': 'Origem desativada',
  'program.create': 'Programa criado',
  'program.update': 'Programa alterado',
  'program.rename': 'Programa renomeado',
  'program.activate': 'Programa ativado',
  'program.deactivate': 'Programa desativado',
  'subject_area.create': 'Área criada',
  'subject_area.update': 'Área alterada',
  'subject_area.rename': 'Área renomeada',
  'subject_area.activate': 'Área ativada',
  'subject_area.deactivate': 'Área desativada',

  'import.create': 'Importação confirmada',

  'certificate.update': 'Certificado corrigido',
  'certificate.cancel': 'Certificado cancelado',
  'certificate.reissue': 'Segunda via',
  'certificate.move_student': 'Certificado movido na mesclagem',

  'signing_batch.create': 'Lote de assinatura criado',
  'signing_batch.pdf_generated': 'PDF do lote gerado',
  'signing_batch.signed': 'Retorno assinado gravado',
  'signing_batch.cancel': 'Lote cancelado',
  'signing_batch.auto_cancel': 'Lote cancelado automaticamente',

  'template.create': 'Template criado',
  'template.publish': 'Template publicado',
  'template.restore': 'Versão do template restaurada',
  'template.duplicate': 'Template duplicado',
  'template.archive': 'Template arquivado',
  'template.unarchive': 'Template desarquivado',
  'template_asset.upload': 'Imagem de template enviada',
  'logo_group.create': 'Grupo de logos criado',
  'logo_group.rename': 'Grupo de logos renomeado',
  'logo_group.delete': 'Grupo de logos removido',
  'logo.create': 'Logo adicionado',
  'logo.update': 'Logo alterado',
  'logo.delete': 'Logo removido',
  'font.upload': 'Fonte enviada',
  'font.import': 'Fonte importada do Google Fonts',
  'font.activate': 'Fonte ativada',
  'font.deactivate': 'Fonte desativada',

  'tool_preset.create': 'Predefinição criada',
  'tool_preset.update': 'Predefinição alterada',
  'tool_preset.delete': 'Predefinição apagada',
  'export.download': 'Lista exportada',
  'audit_log.export': 'Registro de ações exportado',
};

export const ENTITY_LABELS: Record<string, string> = {
  profile: 'Conta',
  user: 'Usuário',
  course: 'Curso',
  edition: 'Edição',
  student: 'Aluno',
  course_source: 'Origem',
  program: 'Programa',
  subject_area: 'Área',
  import: 'Importação',
  certificate: 'Certificado',
  signing_batch: 'Lote de assinatura',
  template: 'Template',
  template_asset: 'Imagem de template',
  logo_group: 'Grupo de logos',
  logo: 'Logo',
  font: 'Fonte',
  tool_preset: 'Predefinição',
  export: 'Exportação',
  audit_log: 'Registro de ações',
};

export function auditActionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export interface AuditEntry {
  id: number;
  createdAt: string;
  actor: { id: string; name: string } | null;
  action: string;
  label: string;
  entity: string;
  entityLabel: string;
  entityId: string | null;
  /** Current name of the item (null when it no longer exists or has no name). */
  entityName: string | null;
  /** Course of an edition (the edition opens inside the course page). */
  courseId: string | null;
  /** The item is deleted (soft delete) right now. */
  entityDeleted: boolean;
  details: Record<string, unknown>;
}

export interface AuditPage {
  items: AuditEntry[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AuditFacets {
  actors: { id: string; name: string; active: boolean }[];
  actions: { action: string; label: string; entity: string }[];
  entities: { entity: string; label: string }[];
}

interface Where {
  sql: string;
  params: unknown[];
}

function buildWhere(query: Record<string, unknown>): Where {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: (n: string) => string, value: unknown) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };

  const actor = queryText(query, 'actor');
  if (actor === 'system') where.push('a.actor_id is null');
  else if (actor) add((n) => `a.actor_id = ${n}`, isUuid(actor) ? actor : null);

  const action = queryText(query, 'action');
  if (action) add((n) => `a.action = ${n}`, action);
  const entity = queryText(query, 'entity');
  if (entity) add((n) => `a.entity = ${n}`, entity);
  const entityId = queryText(query, 'entityId');
  if (entityId) add((n) => `a.entity_id = ${n}`, entityId);

  const fromRaw = queryText(query, 'from');
  const toRaw = queryText(query, 'to');
  const from = fromRaw ? isoDate(fromRaw) : null;
  const to = toRaw ? isoDate(toRaw) : null;
  if (fromRaw && !from) throw new UserError('data inicial inválida (use AAAA-MM-DD)', 422, 'invalid_field');
  if (toRaw && !to) throw new UserError('data final inválida (use AAAA-MM-DD)', 422, 'invalid_field');
  if (from) add((n) => `a.created_at >= (${n}::date)::timestamp at time zone '${TIME_ZONE}'`, from);
  if (to) add((n) => `a.created_at < ((${n}::date + 1)::timestamp at time zone '${TIME_ZONE}')`, to);

  const q = queryText(query, 'q');
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    add((n) => `(a.details::text ilike ${n} or a.entity_id ilike ${n} or p.full_name ilike ${n})`, like);
  }
  return { sql: where.length ? `where ${where.join(' and ')}` : '', params };
}

interface AuditRow {
  id: number | string;
  created_at: Date | string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  details: Record<string, unknown> | string;
  entity_name: string | null;
  course_id: string | null;
  entity_deleted: boolean | null;
}

/** Name (and deletion) of the item the entry is about, when it is one with a page. */
const ENTITY_LOOKUP = `
  left join lateral (
    select x.name, x.course_id, x.deleted from (
      select s.name, null::uuid as course_id, s.deleted_at is not null as deleted
        from public.students s where a.entity = 'student' and s.id::text = a.entity_id
      union all
      select c.name, null::uuid, c.deleted_at is not null
        from public.courses c where a.entity = 'course' and c.id::text = a.entity_id
      union all
      select e.name || ' · ' || co.name, e.course_id, e.deleted_at is not null or co.deleted_at is not null
        from public.editions e join public.courses co on co.id = e.course_id
       where a.entity = 'edition' and e.id::text = a.entity_id
      union all
      select t.name, null::uuid, false
        from public.templates t where a.entity = 'template' and t.id::text = a.entity_id
      union all
      select g.name, null::uuid, false
        from public.logo_groups g where a.entity = 'logo_group' and g.id::text = a.entity_id
      union all
      select lg.name || ' · ' || l.name, null::uuid, false
        from public.logos l join public.logo_groups lg on lg.id = l.group_id
       where a.entity = 'logo' and l.id::text = a.entity_id
      union all
      select coalesce(nullif(u.full_name, ''), au.email), null::uuid, false
        from public.profiles u left join auth.users au on au.id = u.id
       where a.entity in ('user', 'profile') and u.id::text = a.entity_id
      union all
      select 'Lote ' || b.number, null::uuid, false
        from public.signing_batches b where a.entity = 'signing_batch' and b.id::text = a.entity_id
      union all
      select st.name || ' · ' || cc.name, null::uuid, false
        from public.certificates ce
        join public.students st on st.id = ce.student_id
        join public.courses cc on cc.id = ce.course_id
       where a.entity = 'certificate' and ce.id::text = a.entity_id
    ) x limit 1
  ) item on true`;

const iso = (value: Date | string): string => (value instanceof Date ? value.toISOString() : new Date(value).toISOString());

function toEntry(r: AuditRow): AuditEntry {
  return {
    id: Number(r.id),
    createdAt: iso(r.created_at),
    actor: r.actor_id ? { id: r.actor_id, name: r.actor_name || 'usuário sem nome' } : null,
    action: r.action,
    label: auditActionLabel(r.action),
    entity: r.entity,
    entityLabel: ENTITY_LABELS[r.entity] ?? r.entity,
    entityId: r.entity_id,
    entityName: r.entity_name,
    courseId: r.course_id,
    entityDeleted: Boolean(r.entity_deleted),
    details: typeof r.details === 'string' ? (JSON.parse(r.details) as Record<string, unknown>) : (r.details ?? {}),
  };
}

async function queryEntries(db: Db, where: Where, limit: number, offset: number): Promise<AuditEntry[]> {
  const n = where.params.length;
  const rows = await db.query<AuditRow>(
    `select a.id, a.created_at, a.actor_id, p.full_name as actor_name, a.action, a.entity, a.entity_id, a.details,
            item.name as entity_name, item.course_id, item.deleted as entity_deleted
       from public.audit_log a
       left join public.profiles p on p.id = a.actor_id
       ${ENTITY_LOOKUP}
       ${where.sql}
      order by a.created_at desc, a.id desc
      limit $${n + 1} offset $${n + 2}`,
    [...where.params, limit, offset]
  );
  return rows.map(toEntry);
}

export async function listAuditLog(db: Db, query: Record<string, unknown>): Promise<AuditPage> {
  const { page, pageSize, offset } = pagination(query, { defaultSize: 50, maxSize: 200 });
  const where = buildWhere(query);
  const [{ total }] = await db.query<{ total: number }>(
    `select count(*)::int as total from public.audit_log a left join public.profiles p on p.id = a.actor_id ${where.sql}`,
    where.params
  );
  return { items: await queryEntries(db, where, pageSize, offset), total, page, pageSize };
}

/** The options of the filters: everyone who acted, every action and kind of item present. */
export async function auditFacets(db: Db): Promise<AuditFacets> {
  const actors = await db.query<{ id: string; name: string; active: boolean }>(
    `select p.id, coalesce(nullif(p.full_name, ''), u.email, 'usuário sem nome') as name, p.active
       from public.profiles p left join auth.users u on u.id = p.id
      where exists (select 1 from public.audit_log a where a.actor_id = p.id)
      order by p.active desc, 2`
  );
  const actions = await db.query<{ action: string; entity: string }>(
    'select action, min(entity) as entity from public.audit_log group by action order by action'
  );
  const entities = [...new Set(actions.map((a) => a.entity))].sort();
  return {
    actors,
    actions: actions
      .map((a) => ({ action: a.action, entity: a.entity, label: auditActionLabel(a.action) }))
      .sort((x, y) => x.label.localeCompare(y.label, 'pt-BR')),
    entities: entities
      .map((entity) => ({ entity, label: ENTITY_LABELS[entity] ?? entity }))
      .sort((x, y) => x.label.localeCompare(y.label, 'pt-BR')),
  };
}

/** Most rows in one export of the audit log. */
export const MAX_AUDIT_EXPORT = 50_000;

/** Every entry of the filters, for the export (refused above the limit). */
export async function auditEntriesForExport(db: Db, query: Record<string, unknown>): Promise<AuditEntry[]> {
  const where = buildWhere(query);
  const [{ total }] = await db.query<{ total: number }>(
    `select count(*)::int as total from public.audit_log a left join public.profiles p on p.id = a.actor_id ${where.sql}`,
    where.params
  );
  if (total > MAX_AUDIT_EXPORT) {
    throw new UserError(`o filtro tem ${total} ações; o limite da exportação é ${MAX_AUDIT_EXPORT} — refine os filtros`, 422, 'too_many');
  }
  return queryEntries(db, where, Math.max(total, 1), 0);
}
