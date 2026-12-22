// catalog/courses.ts
// Courses and their attributes (docs/cursos-alunos-dashboards/design.md §3,
// docs/banco-de-dados/design.md §8):
//
//   - admin and owner create and edit courses and their attributes;
//   - changing the default hours (`default_hours`) is owner-only;
//   - deactivating a course keeps it (and its editions) but blocks new
//     imports; deleting is the reversible soft delete (owner, later);
//   - the name is unique among non-deleted courses, ignoring
//     case/accents/punctuation (courseKey).

import type { AuthUser } from '../auth';
import { audit } from '../audit';
import { DEFAULT_TEMPLATE_NAME } from '../templates/defaultTemplate';
import type { Db } from '../db';
import { UserError } from '../errors';
import { courseKey } from '../nameNormalizer';
import { Input, queryText } from './input';
import { assertSelectable } from './lists';

export const COURSE_LEVELS = ['introductory', 'intermediate', 'advanced'] as const;
export const MODALITIES = ['in_person', 'live_online', 'self_paced', 'hybrid'] as const;
export type CourseLevel = (typeof COURSE_LEVELS)[number];
export type Modality = (typeof MODALITIES)[number];

export interface ListRef {
  id: string;
  name: string;
  active: boolean;
}

export interface CourseView {
  id: string;
  name: string;
  defaultHours: number;
  active: boolean;
  source: ListRef | null;
  program: ListRef | null;
  area: ListRef | null;
  level: CourseLevel | null;
  defaultModality: Modality | null;
  annualGoal: number | null;
  description: string | null;
  link: string | null;
  tags: string[];
  /** Template the course issues with (design templates §11); null = can't issue yet. */
  template: { id: string; name: string; published: boolean } | null;
  /** Editions (not deleted) and how many of them are open. */
  editions: number;
  openEditions: number;
  /** Certificates not canceled (and not hidden by a deletion), and distinct students in them. */
  certificates: number;
  students: number;
  createdAt: string;
  updatedAt: string;
}

interface CourseRow {
  id: string;
  name: string;
  default_hours: number;
  active: boolean;
  source_id: string | null;
  source_name: string | null;
  source_active: boolean | null;
  program_id: string | null;
  program_name: string | null;
  program_active: boolean | null;
  subject_area_id: string | null;
  area_name: string | null;
  area_active: boolean | null;
  level: CourseLevel | null;
  default_modality: Modality | null;
  annual_goal: number | null;
  description: string | null;
  link: string | null;
  tags: string[];
  template_id: string | null;
  template_name: string | null;
  template_published: boolean | null;
  editions: number;
  open_editions: number;
  certificates: number;
  students: number;
  created_at: Date | string;
  updated_at: Date | string;
}

const iso = (value: Date | string) => (value instanceof Date ? value.toISOString() : String(value));

function ref(id: string | null, name: string | null, active: boolean | null): ListRef | null {
  return id ? { id, name: name ?? '', active: active ?? false } : null;
}

function view(row: CourseRow): CourseView {
  return {
    id: row.id,
    name: row.name,
    defaultHours: Number(row.default_hours),
    active: row.active,
    source: ref(row.source_id, row.source_name, row.source_active),
    program: ref(row.program_id, row.program_name, row.program_active),
    area: ref(row.subject_area_id, row.area_name, row.area_active),
    level: row.level,
    defaultModality: row.default_modality,
    annualGoal: row.annual_goal,
    description: row.description,
    link: row.link,
    tags: row.tags ?? [],
    template: row.template_id ? { id: row.template_id, name: row.template_name ?? '', published: Boolean(row.template_published) } : null,
    editions: row.editions,
    openEditions: row.open_editions,
    certificates: row.certificates,
    students: row.students,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

const SELECT = `
  select c.id, c.name, c.default_hours::float8 as default_hours, c.active,
         c.source_id, s.name as source_name, s.active as source_active,
         c.program_id, p.name as program_name, p.active as program_active,
         c.subject_area_id, a.name as area_name, a.active as area_active,
         c.level, c.default_modality, c.annual_goal, c.description, c.link,
         to_jsonb(c.tags) as tags,
         c.template_id, t.name as template_name, (t.current_version_id is not null) as template_published,
         (select count(*)::int from public.editions e
           where e.course_id = c.id and e.deleted_at is null) as editions,
         (select count(*)::int from public.editions e
           where e.course_id = c.id and e.deleted_at is null and e.status = 'open') as open_editions,
         (select count(*)::int from public.certificates_overview v
           where v.course_id = c.id and v.status <> 'canceled' and not v.hidden_by_deletion) as certificates,
         (select count(distinct v.student_id)::int from public.certificates_overview v
           where v.course_id = c.id and v.status <> 'canceled' and not v.hidden_by_deletion) as students,
         c.created_at, c.updated_at
    from public.courses c
    left join public.course_sources s on s.id = c.source_id
    left join public.programs p       on p.id = c.program_id
    left join public.subject_areas a  on a.id = c.subject_area_id
    left join public.templates t      on t.id = c.template_id
   where c.deleted_at is null`;

export interface CourseFilters {
  q?: string;
  source?: string;
  program?: string;
  area?: string;
  level?: string;
  modality?: string;
  tag?: string;
  /** 'active' | 'inactive' | anything else = all */
  status?: string;
}

export function courseFilters(query: Record<string, unknown>): CourseFilters {
  const pick = (field: string) => queryText(query, field) || undefined;
  return {
    q: pick('q'),
    source: pick('source'),
    program: pick('program'),
    area: pick('area'),
    level: pick('level'),
    modality: pick('modality'),
    tag: pick('tag'),
    status: pick('status'),
  };
}

export async function listCourses(db: Db, filters: CourseFilters = {}): Promise<CourseView[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: (n: string) => string, value: unknown) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };
  const isId = (v?: string) => !!v && /^[0-9a-f-]{36}$/i.test(v);

  if (filters.q) {
    const key = courseKey(filters.q);
    if (key) add((n) => `c.name_key like '%' || ${n} || '%'`, key);
  }
  if (isId(filters.source)) add((n) => `c.source_id = ${n}`, filters.source);
  if (isId(filters.program)) add((n) => `c.program_id = ${n}`, filters.program);
  if (isId(filters.area)) add((n) => `c.subject_area_id = ${n}`, filters.area);
  if (filters.level && (COURSE_LEVELS as readonly string[]).includes(filters.level)) {
    add((n) => `c.level = ${n}::public.course_level`, filters.level);
  }
  if (filters.modality && (MODALITIES as readonly string[]).includes(filters.modality)) {
    add((n) => `c.default_modality = ${n}::public.modality`, filters.modality);
  }
  if (filters.tag) add((n) => `exists (select 1 from unnest(c.tags) t where lower(t) = lower(${n}))`, filters.tag);
  if (filters.status === 'active') where.push('c.active');
  if (filters.status === 'inactive') where.push('not c.active');

  const rows = await db.query<CourseRow>(
    `${SELECT}${where.map((w) => ` and ${w}`).join('')} order by c.active desc, c.name_key`,
    params
  );
  return rows.map(view);
}

export async function getCourse(db: Db, id: string): Promise<CourseView> {
  const [row] = await db.query<CourseRow>(`${SELECT} and c.id = $1`, [id]);
  if (!row) throw new UserError('curso não encontrado', 404, 'not_found');
  return view(row);
}

// ---------------------------------------------------------------------
// Create / update
// ---------------------------------------------------------------------

/** Course form field → column, with its reader. */
type Reader = (input: Input) => unknown;
const FIELDS: { field: string; column: string; read: Reader; sql?: string }[] = [
  { field: 'sourceId', column: 'source_id', read: (i) => i.id('sourceId', 'origem') },
  { field: 'programId', column: 'program_id', read: (i) => i.id('programId', 'programa') },
  { field: 'areaId', column: 'subject_area_id', read: (i) => i.id('areaId', 'área temática') },
  {
    field: 'level',
    column: 'level',
    read: (i) => i.oneOf('level', 'nível', COURSE_LEVELS),
    sql: '::public.course_level',
  },
  {
    field: 'defaultModality',
    column: 'default_modality',
    read: (i) => i.oneOf('defaultModality', 'modalidade padrão', MODALITIES),
    sql: '::public.modality',
  },
  {
    field: 'annualGoal',
    column: 'annual_goal',
    read: (i) => i.number('annualGoal', 'meta anual de concluintes', { integer: true, min: 0, exclusiveMin: true, max: 1_000_000 }),
  },
  { field: 'description', column: 'description', read: (i) => i.longText('description', 'descrição') },
  { field: 'link', column: 'link', read: (i) => i.url('link', 'link') },
  {
    field: 'tags',
    column: 'tags',
    read: (i) => JSON.stringify(i.tags('tags')),
    // tags travel as a JSON array (same path on both database drivers)
    sql: '',
  },
];

const readHours = (input: Input) =>
  input.number('defaultHours', 'a carga horária padrão', { required: true, min: 0, exclusiveMin: true, max: 9999.99 })!;

function readName(input: Input): { name: string; key: string } {
  const name = input.text('name', 'o nome do curso', { required: true, max: 200 })!;
  const key = courseKey(name);
  if (!key) throw new UserError('o nome do curso precisa ter letras ou números', 422, 'invalid_field');
  return { name, key };
}

function valueSql(column: string, n: number, cast = ''): string {
  return column === 'tags' ? `array(select jsonb_array_elements_text($${n}::jsonb))` : `$${n}${cast}`;
}

async function checkLists(db: Db, values: Record<string, unknown>, current?: CourseView): Promise<void> {
  await assertSelectable(db, 'sources', (values.source_id as string | null | undefined) ?? null, current?.source?.id);
  await assertSelectable(db, 'programs', (values.program_id as string | null | undefined) ?? null, current?.program?.id);
  await assertSelectable(db, 'areas', (values.subject_area_id as string | null | undefined) ?? null, current?.area?.id);
}

export async function createCourse(db: Db, user: AuthUser, body: unknown): Promise<CourseView> {
  const input = new Input(body);
  const { name, key } = readName(input);
  const hours = readHours(input);
  const values: Record<string, unknown> = {};
  for (const f of FIELDS) values[f.column] = f.read(input);

  return db.tx(async (tx) => {
    await checkLists(tx, values);
    const columns = ['name', 'name_key', 'default_hours', 'created_by'];
    const params: unknown[] = [name, key, hours, user.id];
    const placeholders = ['$1', '$2', '$3', '$4'];
    for (const f of FIELDS) {
      params.push(values[f.column]);
      columns.push(f.column);
      placeholders.push(valueSql(f.column, params.length, f.sql));
    }
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into public.courses (${columns.join(', ')}) values (${placeholders.join(', ')}) returning id`,
      params
    );
    await audit(tx, user, 'course.create', 'course', id, { name, defaultHours: hours });
    // A new course issues with the default template until another one is
    // chosen (without a published template the import can't proceed).
    const [linked] = await tx.query<{ template_id: string | null }>(
      `update public.courses
          set template_id = (select t.id from public.templates t
                              where t.name = $2 and t.archived_at is null and t.current_version_id is not null
                              order by t.created_at limit 1)
        where id = $1 and template_id is null
        returning template_id`,
      [id, DEFAULT_TEMPLATE_NAME]
    );
    if (linked?.template_id) {
      await audit(tx, user, 'course.set_template', 'course', id, { from: null, to: linked.template_id, automatic: true });
    }
    return getCourse(tx, id);
  });
}

/** The stored value of a field in the view, to diff against what was sent. */
function currentValue(course: CourseView, column: string): unknown {
  switch (column) {
    case 'source_id':
      return course.source?.id ?? null;
    case 'program_id':
      return course.program?.id ?? null;
    case 'subject_area_id':
      return course.area?.id ?? null;
    case 'level':
      return course.level;
    case 'default_modality':
      return course.defaultModality;
    case 'annual_goal':
      return course.annualGoal;
    case 'description':
      return course.description;
    case 'link':
      return course.link;
    case 'tags':
      return JSON.stringify(course.tags);
    default:
      return undefined;
  }
}

export async function updateCourse(db: Db, user: AuthUser, id: string, body: unknown): Promise<CourseView> {
  const input = new Input(body);
  return db.tx(async (tx) => {
    const current = await getCourse(tx, id);
    const sets: string[] = [];
    const params: unknown[] = [id];
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const set = (column: string, value: unknown, sql = '') => {
      params.push(value);
      sets.push(`${column} = ${valueSql(column, params.length, sql)}`);
    };

    if (input.has('name')) {
      const { name, key } = readName(input);
      if (name !== current.name) {
        set('name', name);
        set('name_key', key);
        changes.name = { from: current.name, to: name };
      }
    }
    if (input.has('defaultHours')) {
      const hours = readHours(input);
      if (hours !== current.defaultHours) {
        if (user.role !== 'owner') {
          throw new UserError('só o owner altera a carga horária padrão do curso', 403, 'forbidden');
        }
        set('default_hours', hours);
        changes.defaultHours = { from: current.defaultHours, to: hours };
      }
    }
    if (input.has('active')) {
      const active = input.bool('active', 'ativo');
      if (active !== current.active) {
        set('active', active);
        changes.active = { from: current.active, to: active };
      }
    }
    const values: Record<string, unknown> = {};
    for (const f of FIELDS) {
      if (!input.has(f.field)) continue;
      const value = f.read(input);
      const before = currentValue(current, f.column);
      if (value === before) continue;
      values[f.column] = value;
      set(f.column, value, f.sql);
      changes[f.field] = {
        from: f.column === 'tags' ? current.tags : before,
        to: f.column === 'tags' ? JSON.parse(value as string) : value,
      };
    }

    if (sets.length === 0) return current;
    await checkLists(tx, values, current);
    await tx.query(`update public.courses set ${sets.join(', ')} where id = $1`, params);

    const keys = Object.keys(changes);
    const action =
      keys.length === 1 && changes.active ? (changes.active.to ? 'course.activate' : 'course.deactivate') : 'course.update';
    await audit(tx, user, action, 'course', id, changes);
    if (changes.defaultHours) {
      await audit(tx, user, 'course.update_hours', 'course', id, changes.defaultHours as Record<string, unknown>);
    }
    return getCourse(tx, id);
  });
}
