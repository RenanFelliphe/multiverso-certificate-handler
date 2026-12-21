// catalog/lists.ts
// Managed lists of course attributes (docs/cursos-alunos-dashboards/design.md §3.1):
// origin/provider, program/initiative and subject area.
//
//   - everyone reads them (to fill the course form);
//   - only the owner creates, renames, deactivates and reactivates items;
//   - items are never deleted: an inactive item disappears from the
//     options for new choices but stays on the courses that use it;
//   - names are unique per list ignoring accents/case (courseKey).

import type { AuthUser } from '../auth';
import { audit } from '../audit';
import type { Db } from '../db';
import { UserError } from '../errors';
import { courseKey } from '../nameNormalizer';
import { Input } from './input';

export const LIST_KINDS = {
  sources: {
    table: 'public.course_sources', column: 'source_id', entity: 'course_source',
    label: 'a origem', notFound: 'origem não encontrada', inactive: 'a origem escolhida está desativada',
  },
  programs: {
    table: 'public.programs', column: 'program_id', entity: 'program',
    label: 'o programa', notFound: 'programa não encontrado', inactive: 'o programa escolhido está desativado',
  },
  areas: {
    table: 'public.subject_areas', column: 'subject_area_id', entity: 'subject_area',
    label: 'a área temática', notFound: 'área temática não encontrada',
    inactive: 'a área temática escolhida está desativada',
  },
} as const;

export type ListKind = keyof typeof LIST_KINDS;

export interface ListItem {
  id: string;
  name: string;
  active: boolean;
  /** Courses (not deleted) using the item. */
  courses: number;
}

export function listKind(value: unknown): ListKind {
  if (typeof value === 'string' && Object.prototype.hasOwnProperty.call(LIST_KINDS, value)) return value as ListKind;
  throw new UserError('lista desconhecida (use sources, programs ou areas)', 404, 'not_found');
}

interface ItemRow {
  id: string;
  name: string;
  active: boolean;
  courses: number;
}

async function listItems(db: Db, kind: ListKind): Promise<ListItem[]> {
  const { table, column } = LIST_KINDS[kind];
  return db.query<ItemRow>(
    `select i.id, i.name, i.active,
            (select count(*)::int from public.courses c where c.${column} = i.id and c.deleted_at is null) as courses
       from ${table} i
      order by i.active desc, i.name_key`
  );
}

export async function allLists(db: Db): Promise<Record<ListKind, ListItem[]>> {
  const [sources, programs, areas] = await Promise.all([
    listItems(db, 'sources'),
    listItems(db, 'programs'),
    listItems(db, 'areas'),
  ]);
  return { sources, programs, areas };
}

async function getItem(db: Db, kind: ListKind, id: string): Promise<ListItem> {
  const { table, column, notFound } = LIST_KINDS[kind];
  const [row] = await db.query<ItemRow>(
    `select i.id, i.name, i.active,
            (select count(*)::int from public.courses c where c.${column} = i.id and c.deleted_at is null) as courses
       from ${table} i where i.id = $1`,
    [id]
  );
  if (!row) throw new UserError(notFound, 404, 'not_found');
  return row;
}

function itemName(input: Input, label: string): { name: string; key: string } {
  const name = input.text('name', `o nome (${label})`, { required: true, max: 120 })!;
  const key = courseKey(name);
  if (!key) throw new UserError('o nome precisa ter letras ou números', 422, 'invalid_field');
  return { name, key };
}

export async function createItem(db: Db, user: AuthUser, kind: ListKind, body: unknown): Promise<ListItem> {
  const { table, entity, label } = LIST_KINDS[kind];
  const { name, key } = itemName(new Input(body), label);
  return db.tx(async (tx) => {
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into ${table} (name, name_key, created_by) values ($1, $2, $3) returning id`,
      [name, key, user.id]
    );
    await audit(tx, user, `${entity}.create`, entity, id, { name });
    return getItem(tx, kind, id);
  });
}

/** Rename and/or (de)activate. */
export async function updateItem(db: Db, user: AuthUser, kind: ListKind, id: string, body: unknown): Promise<ListItem> {
  const { table, entity, label } = LIST_KINDS[kind];
  const input = new Input(body);
  return db.tx(async (tx) => {
    const current = await getItem(tx, kind, id);
    const changes: Record<string, { from: unknown; to: unknown }> = {};

    if (input.has('name')) {
      const { name, key } = itemName(input, label);
      if (name !== current.name) {
        await tx.query(`update ${table} set name = $2, name_key = $3 where id = $1`, [id, name, key]);
        changes.name = { from: current.name, to: name };
      }
    }
    if (input.has('active')) {
      const active = input.bool('active', 'ativo');
      if (active !== current.active) {
        await tx.query(`update ${table} set active = $2 where id = $1`, [id, active]);
        changes.active = { from: current.active, to: active };
      }
    }
    if (Object.keys(changes).length === 0) return current;

    const action =
      changes.active && !changes.name ? (changes.active.to ? 'activate' : 'deactivate') : 'update';
    await audit(tx, user, `${entity}.${action}`, entity, id, changes);
    return getItem(tx, kind, id);
  });
}

/**
 * Checks a list item chosen in the course form: it must exist and be
 * active — unless the course already had it (an inactive item stays on
 * the courses that use it).
 */
export async function assertSelectable(
  db: Db,
  kind: ListKind,
  id: string | null,
  current: string | null = null
): Promise<void> {
  if (id === null || id === current) return;
  const { table, notFound, inactive } = LIST_KINDS[kind];
  const [row] = await db.query<{ active: boolean }>(`select active from ${table} where id = $1`, [id]);
  if (!row) throw new UserError(notFound, 422, 'invalid_field');
  if (!row.active) throw new UserError(inactive, 422, 'invalid_field');
}
