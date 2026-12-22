// tools/presets.ts
// Saved tool configurations (docs/ferramentas-pdf/design.md §5.6, plan F5).
//
// Anyone logged in saves a configuration with a name and sees everyone's
// (they're shared). Renaming, overwriting or deleting: the owner any of
// them, an admin only the ones they created (design §9). The name is
// unique per tool (tool_presets_name_unique).
//
// Built-in presets ("Retorno Certisign") live in @certificados/page-planner
// and aren't stored here.

import { parseSplitConfig } from '@certificados/page-planner';
import { audit } from '../audit';
import type { AuthUser } from '../auth';
import { Input, isUuid } from '../catalog/input';
import type { Db } from '../db';
import { UserError } from '../errors';
import type { ToolKind } from '../jobs/engine';

const PRESET_TOOLS: ToolKind[] = ['split', 'merge', 'generate'];
const MAX_CONFIG_BYTES = 200_000;

export interface PresetView {
  id: string;
  tool: ToolKind;
  name: string;
  config: unknown;
  createdBy: { id: string; name: string } | null;
  /** The logged-in user may rename, overwrite and delete it. */
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

interface PresetRow {
  id: string;
  tool: ToolKind;
  name: string;
  config: unknown;
  created_by: string | null;
  creator_name: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

const SELECT = `
  select t.id, t.tool, t.name, t.config, t.created_by, p.full_name as creator_name, t.created_at, t.updated_at
    from public.tool_presets t
    left join public.profiles p on p.id = t.created_by`;

function view(row: PresetRow, user: AuthUser): PresetView {
  return {
    id: row.id,
    tool: row.tool,
    name: row.name,
    config: typeof row.config === 'string' ? JSON.parse(row.config) : row.config,
    createdBy: row.created_by ? { id: row.created_by, name: row.creator_name ?? '' } : null,
    canEdit: user.role === 'owner' || row.created_by === user.id,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function toolOf(value: unknown): ToolKind {
  if (typeof value !== 'string' || !(PRESET_TOOLS as string[]).includes(value)) {
    throw new UserError('ferramenta inválida (use split, merge ou generate)', 422, 'invalid_field');
  }
  return value as ToolKind;
}

/** The configuration, validated for the tool (the split one fully, the others by size). */
function configOf(tool: ToolKind, value: unknown): unknown {
  if (tool === 'split') {
    const parsed = parseSplitConfig(value);
    if ('error' in parsed) throw new UserError(`configuração inválida: ${parsed.error}`, 422, 'invalid_field');
    return parsed.config;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new UserError('configuração inválida', 422, 'invalid_field');
  }
  return value;
}

function checkSize(config: unknown): string {
  const text = JSON.stringify(config);
  if (text.length > MAX_CONFIG_BYTES) throw new UserError('configuração grande demais para uma predefinição', 422, 'invalid_field');
  return text;
}

export async function listPresets(db: Db, user: AuthUser, query: Record<string, unknown>): Promise<PresetView[]> {
  const tool = query.tool === undefined ? null : toolOf(query.tool);
  const rows = await db.query<PresetRow>(
    `${SELECT} ${tool ? 'where t.tool = $1::public.tool_kind' : ''} order by t.tool, lower(t.name)`,
    tool ? [tool] : []
  );
  return rows.map((r) => view(r, user));
}

async function presetRow(db: Db, id: string, { lock = false } = {}): Promise<PresetRow> {
  if (!isUuid(id)) throw new UserError('predefinição não encontrada', 404, 'not_found');
  const [row] = await db.query<PresetRow>(`${SELECT} where t.id = $1${lock ? ' for update of t' : ''}`, [id]);
  if (!row) throw new UserError('predefinição não encontrada', 404, 'not_found');
  return row;
}

function assertCanEdit(user: AuthUser, row: PresetRow, action: string): void {
  if (user.role !== 'owner' && row.created_by !== user.id) {
    throw new UserError(`só o owner ou quem criou a predefinição pode ${action}`, 403, 'forbidden');
  }
}

export async function createPreset(db: Db, user: AuthUser, body: unknown): Promise<PresetView> {
  const input = new Input(body);
  const tool = toolOf(input.raw('tool'));
  const name = input.text('name', 'o nome da predefinição', { required: true, max: 80 })!;
  const config = checkSize(configOf(tool, input.raw('config')));
  return db.tx(async (tx) => {
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into public.tool_presets (tool, name, config, created_by) values ($1::public.tool_kind, $2, $3::jsonb, $4) returning id`,
      [tool, name, config, user.id]
    );
    await audit(tx, user, 'tool_preset.create', 'tool_preset', id, { tool, name });
    return view(await presetRow(tx, id), user);
  });
}

/** { name?, config? } */
export async function updatePreset(db: Db, user: AuthUser, id: string, body: unknown): Promise<PresetView> {
  const input = new Input(body);
  return db.tx(async (tx) => {
    const row = await presetRow(tx, id, { lock: true });
    assertCanEdit(user, row, 'alterar');
    const sets: string[] = [];
    const params: unknown[] = [id];
    const changes: Record<string, unknown> = {};
    if (input.has('name')) {
      const name = input.text('name', 'o nome da predefinição', { required: true, max: 80 })!;
      if (name !== row.name) {
        params.push(name);
        sets.push(`name = $${params.length}`);
        changes.name = { from: row.name, to: name };
      }
    }
    if (input.has('config')) {
      params.push(checkSize(configOf(row.tool, input.raw('config'))));
      sets.push(`config = $${params.length}::jsonb`);
      changes.config = true;
    }
    if (sets.length > 0) {
      await tx.query(`update public.tool_presets set ${sets.join(', ')} where id = $1`, params);
      await audit(tx, user, 'tool_preset.update', 'tool_preset', id, { tool: row.tool, ...changes });
    }
    return view(await presetRow(tx, id), user);
  });
}

export async function deletePreset(db: Db, user: AuthUser, id: string): Promise<{ id: string }> {
  return db.tx(async (tx) => {
    const row = await presetRow(tx, id, { lock: true });
    assertCanEdit(user, row, 'apagar');
    await tx.query('delete from public.tool_presets where id = $1', [id]);
    await audit(tx, user, 'tool_preset.delete', 'tool_preset', id, { tool: row.tool, name: row.name });
    return { id };
  });
}
