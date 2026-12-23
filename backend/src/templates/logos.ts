// templates/logos.ts
// Logo library (prisma/migrations/20261229120000_logos.sql, order in
// 20261230120000_logo_order.sql): groups (one
// company or brand) with named logos (its variations). A logo points to an
// image already uploaded to /api/template-assets; templates use the image
// itself, so renaming, re-pointing or removing a logo never changes them.

import type { AuthUser } from '../auth';
import { audit } from '../audit';
import { isUuid, tidy } from '../catalog/input';
import type { Db } from '../db';
import { UserError } from '../errors';
import { assetView, type AssetRow, type AssetView } from './uploads';

export interface LogoView {
  id: string;
  groupId: string;
  name: string;
  asset: AssetView;
  createdAt: string;
  updatedAt: string;
}

export interface LogoGroupView {
  id: string;
  name: string;
  createdAt: string;
  logos: LogoView[];
}

interface GroupRow {
  id: string;
  name: string;
  created_at: Date | string;
}

type LogoRow = AssetRow & {
  logo_id: string;
  group_id: string;
  logo_name: string;
  logo_created_at: Date | string;
  logo_updated_at: Date | string;
};

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : String(v));

const LOGO_SELECT = `
  select l.id as logo_id, l.group_id, l.name as logo_name, l.created_at as logo_created_at, l.updated_at as logo_updated_at,
         a.id, a.kind, a.mime, a.original_name, a.storage_path, a.width_px::float8 as width_px,
         a.height_px::float8 as height_px, a.size_bytes, a.uploaded_at
    from public.logos l
    join public.template_assets a on a.id = l.asset_id`;

function logoView(row: LogoRow): LogoView {
  return {
    id: row.logo_id,
    groupId: row.group_id,
    name: row.logo_name,
    asset: assetView(row),
    createdAt: iso(row.logo_created_at),
    updatedAt: iso(row.logo_updated_at),
  };
}

function nameFrom(value: unknown, what: string): string {
  const name = typeof value === 'string' ? tidy(value) : '';
  if (name.length < 1 || name.length > 120) throw new UserError(`informe o nome do ${what} (1 a 120 caracteres)`, 422, 'invalid_field');
  return name;
}

const body = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

// ---------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------

/** Every group (alphabetical) with its logos (in their order: position). */
export async function listLogoGroups(db: Db): Promise<LogoGroupView[]> {
  const groups = await db.query<GroupRow>('select id, name, created_at from public.logo_groups order by lower(name)');
  const logos = await db.query<LogoRow>(`${LOGO_SELECT} order by l.position, l.created_at, l.id`);
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    createdAt: iso(g.created_at),
    logos: logos.filter((l) => l.group_id === g.id).map(logoView),
  }));
}

async function getGroup(db: Db, id: string): Promise<LogoGroupView> {
  const [group] = await db.query<GroupRow>('select id, name, created_at from public.logo_groups where id = $1', [id]);
  if (!group) throw new UserError('grupo de logos não encontrado', 404, 'not_found');
  const logos = await db.query<LogoRow>(`${LOGO_SELECT} where l.group_id = $1 order by l.position, l.created_at, l.id`, [id]);
  return { id: group.id, name: group.name, createdAt: iso(group.created_at), logos: logos.map(logoView) };
}

async function checkGroupName(db: Db, name: string, exceptId?: string): Promise<void> {
  const [taken] = await db.query('select 1 from public.logo_groups where lower(name) = lower($1) and id is distinct from $2::uuid', [
    name,
    exceptId ?? null,
  ]);
  if (taken) throw new UserError(`já existe o grupo "${name}"`, 409, 'duplicate');
}

export async function createLogoGroup(db: Db, user: AuthUser, input: unknown): Promise<LogoGroupView> {
  const name = nameFrom(body(input).name, 'grupo');
  await checkGroupName(db, name);
  const id = await db.tx(async (tx) => {
    const [row] = await tx.query<{ id: string }>('insert into public.logo_groups (name, created_by) values ($1, $2) returning id', [name, user.id]);
    await audit(tx, user, 'logo_group.create', 'logo_group', row.id, { name });
    return row.id;
  });
  return getGroup(db, id);
}

export async function renameLogoGroup(db: Db, user: AuthUser, id: string, input: unknown): Promise<LogoGroupView> {
  const before = await getGroup(db, id);
  const name = nameFrom(body(input).name, 'grupo');
  if (name !== before.name) {
    await checkGroupName(db, name, id);
    await db.tx(async (tx) => {
      await tx.query('update public.logo_groups set name = $2 where id = $1', [id, name]);
      await audit(tx, user, 'logo_group.rename', 'logo_group', id, { from: before.name, to: name });
    });
  }
  return getGroup(db, id);
}

/** Removes the group and its logos (the images stay: templates may use them). */
export async function deleteLogoGroup(db: Db, user: AuthUser, id: string): Promise<void> {
  const group = await getGroup(db, id);
  await db.tx(async (tx) => {
    await tx.query('delete from public.logo_groups where id = $1', [id]);
    await audit(tx, user, 'logo_group.delete', 'logo_group', id, { name: group.name, logos: group.logos.map((l) => l.name) });
  });
}

// ---------------------------------------------------------------------
// Logos
// ---------------------------------------------------------------------

async function getLogo(db: Db, id: string): Promise<LogoView> {
  const [row] = await db.query<LogoRow>(`${LOGO_SELECT} where l.id = $1`, [id]);
  if (!row) throw new UserError('logo não encontrado', 404, 'not_found');
  return logoView(row);
}

async function checkGroup(db: Db, value: unknown): Promise<string> {
  if (!isUuid(value)) throw new UserError('escolha o grupo do logo', 422, 'invalid_field');
  const [row] = await db.query('select 1 from public.logo_groups where id = $1', [value]);
  if (!row) throw new UserError('grupo de logos não encontrado', 404, 'not_found');
  return value;
}

async function checkImage(db: Db, value: unknown): Promise<string> {
  if (!isUuid(value)) throw new UserError('envie a imagem do logo', 422, 'invalid_field');
  const [row] = await db.query<{ kind: string }>('select kind from public.template_assets where id = $1', [value]);
  if (!row) throw new UserError('imagem não encontrada', 404, 'not_found');
  if (row.kind !== 'image') throw new UserError('o logo precisa ser uma imagem PNG ou JPG', 422, 'invalid_field');
  return value;
}

/** The position after the last logo of group $1: a new or moved logo goes to the end. */
const NEXT_POSITION = '(select coalesce(max(position) + 1, 0) from public.logos where group_id = $1)';

/** { logoIds }: every logo of the group, in the new order (drag and drop). */
export async function reorderLogos(db: Db, user: AuthUser, groupId: string, input: unknown): Promise<LogoGroupView> {
  const before = await getGroup(db, groupId);
  const ids = body(input).logoIds;
  const current = before.logos.map((l) => l.id);
  if (
    !Array.isArray(ids) ||
    ids.length !== current.length ||
    new Set(ids).size !== ids.length ||
    !ids.every((id) => typeof id === 'string' && current.includes(id))
  ) {
    throw new UserError('a lista de logos mudou; recarregue e tente de novo', 409, 'conflict');
  }
  if (ids.some((id, i) => id !== current[i])) {
    await db.tx(async (tx) => {
      await tx.query(
        `update public.logos l set position = o.n
           from (select id::uuid as id, (ord - 1)::int as n from unnest($2::text[]) with ordinality as t(id, ord)) o
          where l.id = o.id and l.group_id = $1`,
        [groupId, ids]
      );
      await audit(tx, user, 'logo_group.reorder', 'logo_group', groupId, {
        name: before.name,
        order: ids.map((id) => before.logos.find((l) => l.id === id)!.name),
      });
    });
  }
  return getGroup(db, groupId);
}

/** { groupId, name, assetId }: the image comes from POST /api/template-assets. */
export async function createLogo(db: Db, user: AuthUser, input: unknown): Promise<LogoView> {
  const data = body(input);
  const groupId = await checkGroup(db, data.groupId);
  const name = nameFrom(data.name, 'logo');
  const assetId = await checkImage(db, data.assetId);
  const id = await db.tx(async (tx) => {
    const [row] = await tx.query<{ id: string }>(
      `insert into public.logos (group_id, asset_id, name, created_by, position)
       values ($1, $2, $3, $4, ${NEXT_POSITION})
       returning id`,
      [groupId, assetId, name, user.id]
    );
    await audit(tx, user, 'logo.create', 'logo', row.id, { name, groupId, assetId });
    return row.id;
  });
  return getLogo(db, id);
}

/** { name?, groupId?, assetId? }: rename, move to another group or swap the image. */
export async function updateLogo(db: Db, user: AuthUser, id: string, input: unknown): Promise<LogoView> {
  const before = await getLogo(db, id);
  const data = body(input);
  const name = data.name === undefined ? before.name : nameFrom(data.name, 'logo');
  const groupId = data.groupId === undefined ? before.groupId : await checkGroup(db, data.groupId);
  const assetId = data.assetId === undefined ? before.asset.id : await checkImage(db, data.assetId);
  const changes: Record<string, unknown> = {};
  if (name !== before.name) changes.name = { from: before.name, to: name };
  if (groupId !== before.groupId) changes.groupId = { from: before.groupId, to: groupId };
  if (assetId !== before.asset.id) changes.assetId = { from: before.asset.id, to: assetId };
  if (Object.keys(changes).length > 0) {
    await db.tx(async (tx) => {
      // moved to another group: goes to its end
      const position = groupId === before.groupId ? 'position' : NEXT_POSITION.replace('$1', '$3');
      await tx.query(`update public.logos set name = $2, group_id = $3, asset_id = $4, position = ${position} where id = $1`, [id, name, groupId, assetId]);
      await audit(tx, user, 'logo.update', 'logo', id, changes);
    });
  }
  return getLogo(db, id);
}

/** Removes the logo from the library; the image stays (templates may use it). */
export async function deleteLogo(db: Db, user: AuthUser, id: string): Promise<void> {
  const logo = await getLogo(db, id);
  await db.tx(async (tx) => {
    await tx.query('delete from public.logos where id = $1', [id]);
    await audit(tx, user, 'logo.delete', 'logo', id, { name: logo.name, groupId: logo.groupId, assetId: logo.asset.id });
  });
}
