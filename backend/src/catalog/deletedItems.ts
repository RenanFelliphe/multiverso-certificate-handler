// catalog/deletedItems.ts
// Configurações › Itens excluídos (owner; M8 simple version, completed in
// M12): the students, courses and editions deleted reversibly
// (catalog/deletion.ts). Editions of a deleted course aren't listed: they
// come back with the course.
//
// Filters: kind, q (name — accents and case ignored — or a student's
// e-mail), by (who deleted), from/to (day of the deletion, Brasília time);
// newest first, paginated. `counts` has the totals per kind under the other
// filters (the tabs of the screen), `deleters` the people who deleted
// something (options of the filter).

import type { Db } from '../db';
import { UserError } from '../errors';
import { nameKey } from '../nameNormalizer';
import type { DeletableKind } from './deletion';
import { isoDate, isUuid, pagination, queryText } from './input';

export interface DeletedItem {
  kind: DeletableKind;
  id: string;
  name: string;
  /** E-mail of a student, course of an edition. */
  context: string | null;
  /** Course of an edition. */
  courseId: string | null;
  deletedAt: string;
  deletedBy: string | null;
  deletedById: string | null;
  /** Certificates (not canceled) hidden by this deletion. */
  certificates: number;
  /** Editions hidden along with a deleted course. */
  editions: number;
}

export interface DeletedPage {
  items: DeletedItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<DeletableKind, number>;
  deleters: { id: string; name: string }[];
}

const KINDS: DeletableKind[] = ['student', 'course', 'edition'];

const DELETED_UNION = `
  select 'student'::text as kind, s.id, s.name, s.email as context, null::uuid as course_id,
         s.deleted_at, s.deleted_by, s.name_key as search_key,
         (select count(*)::int from public.certificates c where c.student_id = s.id and c.status <> 'canceled') as certificates,
         0 as editions
    from public.students s
   where s.deleted_at is not null
  union all
  select 'course', c.id, c.name, null, null, c.deleted_at, c.deleted_by, c.name_key,
         (select count(*)::int from public.certificates x where x.course_id = c.id and x.status <> 'canceled'),
         (select count(*)::int from public.editions e where e.course_id = c.id and e.deleted_at is null)
    from public.courses c
   where c.deleted_at is not null
  union all
  select 'edition', e.id, e.name, co.name, co.id, e.deleted_at, e.deleted_by, null,
         (select count(*)::int from public.certificates x where x.edition_id = e.id and x.status <> 'canceled'),
         0
    from public.editions e join public.courses co on co.id = e.course_id
   where e.deleted_at is not null and co.deleted_at is null`;

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listDeleted(db: Db, query: Record<string, unknown> = {}): Promise<DeletedPage> {
  const { page, pageSize, offset } = pagination(query, { defaultSize: 50, maxSize: 200 });
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: (n: string) => string, value: unknown) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };

  const q = queryText(query, 'q');
  if (q) {
    // nameKey for the names (accents/case ignored), plain text for e-mails and editions.
    const key = nameKey(q);
    params.push(key ? `%${escapeLike(key)}%` : null, `%${escapeLike(q.toLowerCase())}%`);
    const k = `$${params.length - 1}`;
    const l = `$${params.length}`;
    where.push(`(d.search_key like ${k} or lower(d.name) like ${l} or lower(coalesce(d.context, '')) like ${l})`);
  }
  const by = queryText(query, 'by');
  if (by) add((n) => `d.deleted_by = ${n}`, isUuid(by) ? by : null);

  const fromRaw = queryText(query, 'from');
  const toRaw = queryText(query, 'to');
  const from = fromRaw ? isoDate(fromRaw) : null;
  const to = toRaw ? isoDate(toRaw) : null;
  if (fromRaw && !from) throw new UserError('data inicial inválida (use AAAA-MM-DD)', 422, 'invalid_field');
  if (toRaw && !to) throw new UserError('data final inválida (use AAAA-MM-DD)', 422, 'invalid_field');
  if (from) add((n) => `d.deleted_at >= (${n}::date)::timestamp at time zone 'America/Sao_Paulo'`, from);
  if (to) add((n) => `d.deleted_at < ((${n}::date + 1)::timestamp at time zone 'America/Sao_Paulo')`, to);

  const kind = queryText(query, 'kind');
  if (kind && !KINDS.includes(kind as DeletableKind)) {
    throw new UserError('tipo inválido (use student, course ou edition)', 422, 'invalid_field');
  }

  const sqlWhere = (clauses: string[]) => (clauses.length ? `where ${clauses.join(' and ')}` : '');

  const countRows = await db.query<{ kind: DeletableKind; count: number }>(
    `select d.kind, count(*)::int as count from (${DELETED_UNION}) d ${sqlWhere(where)} group by d.kind`,
    params
  );
  const counts = { student: 0, course: 0, edition: 0 } as Record<DeletableKind, number>;
  for (const r of countRows) counts[r.kind] = r.count;
  const total = kind ? counts[kind as DeletableKind] : counts.student + counts.course + counts.edition;

  const listParams = kind ? [...params, kind] : params;
  const listClauses = kind ? [...where, `d.kind = $${listParams.length}`] : where;
  const rows = await db.query<{
    kind: DeletableKind;
    id: string;
    name: string;
    context: string | null;
    course_id: string | null;
    deleted_at: Date | string;
    deleted_by: string | null;
    deleted_by_name: string | null;
    certificates: number;
    editions: number;
  }>(
    `select d.kind, d.id, d.name, d.context, d.course_id, d.deleted_at, d.deleted_by, p.full_name as deleted_by_name,
            d.certificates, d.editions
       from (${DELETED_UNION}) d left join public.profiles p on p.id = d.deleted_by
       ${sqlWhere(listClauses)}
      order by d.deleted_at desc, d.name
      limit $${listParams.length + 1} offset $${listParams.length + 2}`,
    [...listParams, pageSize, offset]
  );

  const deleters = await db.query<{ id: string; name: string }>(
    `select distinct p.id, p.full_name as name
       from (${DELETED_UNION}) d join public.profiles p on p.id = d.deleted_by
      order by 2`
  );

  return {
    items: rows.map((r) => ({
      kind: r.kind,
      id: r.id,
      name: r.name,
      context: r.context,
      courseId: r.course_id,
      deletedAt: r.deleted_at instanceof Date ? r.deleted_at.toISOString() : new Date(r.deleted_at).toISOString(),
      deletedBy: r.deleted_by_name,
      deletedById: r.deleted_by,
      certificates: r.certificates,
      editions: r.editions,
    })),
    total,
    page,
    pageSize,
    counts,
    deleters,
  };
}
