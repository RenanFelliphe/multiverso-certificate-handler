// catalog/editions.ts
// Editions: a class/batch of a course (docs/cursos-alunos-dashboards/design.md §2).
//
//   - name free but unique within the course (among non-deleted editions);
//   - period start ≤ end; modality suggested by the course's default;
//   - dates as an interval (start and end) or as the class days chosen on a
//     calendar (start and end are then the first and last of them): the
//     variable {edicao_data} writes one or the other;
//   - admin and owner create, edit, close and reopen;
//   - a closed edition accepts no new imports (checked by the import, M5);
//   - new editions only on an active course.

import type { AuthUser } from '../auth';
import { audit } from '../audit';
import type { Db } from '../db';
import { UserError } from '../errors';
import { MODALITIES, type Modality } from './courses';
import { Input, isoDate } from './input';

export interface EditionView {
  id: string;
  courseId: string;
  courseName: string;
  name: string;
  startsOn: string;
  endsOn: string;
  /** "interval": startsOn–endsOn; "days": the classDays. */
  dateMode: DateMode;
  /** yyyy-mm-dd, sorted (mode "days"); empty otherwise. */
  classDays: string[];
  modality: Modality;
  city: string | null;
  instructors: string | null;
  goal: number | null;
  enrolledCount: number | null;
  status: 'open' | 'closed';
  /** Certificates not canceled (and not hidden by a deletion). */
  certificates: number;
  createdAt: string;
  updatedAt: string;
}

interface EditionRow {
  id: string;
  course_id: string;
  course_name: string;
  name: string;
  starts_on: string;
  ends_on: string;
  date_mode: DateMode;
  class_days: string[] | null;
  modality: Modality;
  city: string | null;
  instructors: string | null;
  goal: number | null;
  enrolled_count: number | null;
  status: 'open' | 'closed';
  certificates: number;
  created_at: Date | string;
  updated_at: Date | string;
}

export const DATE_MODES = ['interval', 'days'] as const;
export type DateMode = (typeof DATE_MODES)[number];

const iso = (value: Date | string) => (value instanceof Date ? value.toISOString() : String(value));

function view(row: EditionRow): EditionView {
  return {
    id: row.id,
    courseId: row.course_id,
    courseName: row.course_name,
    name: row.name,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    dateMode: row.date_mode,
    classDays: row.date_mode === 'days' ? (row.class_days ?? []) : [],
    modality: row.modality,
    city: row.city,
    instructors: row.instructors,
    goal: row.goal,
    enrolledCount: row.enrolled_count,
    status: row.status,
    certificates: row.certificates,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

const SELECT = `
  select e.id, e.course_id, c.name as course_name, e.name,
         e.starts_on::text as starts_on, e.ends_on::text as ends_on,
         e.date_mode, e.class_days::text[] as class_days,
         e.modality, e.city, e.instructors, e.goal, e.enrolled_count, e.status,
         (select count(*)::int from public.certificates_overview v
           where v.edition_id = e.id and v.status <> 'canceled' and not v.hidden_by_deletion) as certificates,
         e.created_at, e.updated_at
    from public.editions e
    join public.courses c on c.id = e.course_id
   where e.deleted_at is null and c.deleted_at is null`;

/** Editions of a course, most recent first. */
export async function listEditions(db: Db, courseId: string): Promise<EditionView[]> {
  const rows = await db.query<EditionRow>(`${SELECT} and e.course_id = $1 order by e.starts_on desc, e.name`, [courseId]);
  return rows.map(view);
}

/** Every edition (of one course, when given): course name, then most recent first. Exports (C8). */
export async function listAllEditions(db: Db, courseId?: string | null): Promise<EditionView[]> {
  const rows = await db.query<EditionRow>(
    `${SELECT}${courseId ? ' and e.course_id = $1' : ''} order by c.name_key, e.starts_on desc, e.name`,
    courseId ? [courseId] : []
  );
  return rows.map(view);
}

export async function getEdition(db: Db, id: string): Promise<EditionView> {
  const [row] = await db.query<EditionRow>(`${SELECT} and e.id = $1`, [id]);
  if (!row) throw new UserError('edição não encontrada', 404, 'not_found');
  return view(row);
}

// ---------------------------------------------------------------------

type Reader = (input: Input) => unknown;
const OPTIONAL_FIELDS: { field: keyof EditionView; column: string; read: Reader }[] = [
  { field: 'city', column: 'city', read: (i) => i.text('city', 'cidade/local', { max: 120 }) },
  { field: 'instructors', column: 'instructors', read: (i) => i.text('instructors', 'instrutor(es)', { max: 300 }) },
  {
    field: 'goal',
    column: 'goal',
    read: (i) => i.number('goal', 'meta de concluintes', { integer: true, min: 0, exclusiveMin: true, max: 1_000_000 }),
  },
  {
    field: 'enrolledCount',
    column: 'enrolled_count',
    read: (i) => i.number('enrolledCount', 'inscritos', { integer: true, min: 0, max: 1_000_000 }),
  },
];

function checkPeriod(startsOn: string, endsOn: string): void {
  if (endsOn < startsOn) throw new UserError('o fim da edição não pode ser antes do início', 422, 'invalid_field');
}

const MAX_CLASS_DAYS = 366;

/** The class days sent (yyyy-mm-dd), sorted and without repeats. */
function readClassDays(input: Input): string[] {
  const raw = input.raw('classDays');
  if (!Array.isArray(raw)) throw new UserError('dias de aula: envie uma lista de datas', 422, 'invalid_field');
  const days = new Set<string>();
  for (const value of raw) {
    const day = typeof value === 'string' ? isoDate(value.trim()) : null;
    if (!day) throw new UserError('dias de aula: data inválida (use AAAA-MM-DD)', 422, 'invalid_field');
    days.add(day);
  }
  if (days.size === 0) throw new UserError('marque pelo menos um dia de aula', 422, 'invalid_field');
  if (days.size > MAX_CLASS_DAYS) throw new UserError(`no máximo ${MAX_CLASS_DAYS} dias de aula`, 422, 'invalid_field');
  return [...days].sort();
}

/**
 * The edition's dates: by days (start and end follow them) or by interval.
 * `current` fills what an update didn't send.
 */
function readDates(input: Input, current?: EditionView): { dateMode: DateMode; classDays: string[]; startsOn: string; endsOn: string } {
  const dateMode = (input.oneOf('dateMode', 'forma das datas', DATE_MODES) ?? current?.dateMode ?? 'interval') as DateMode;
  if (dateMode === 'days') {
    const classDays = input.has('classDays') || !current?.classDays.length ? readClassDays(input) : current.classDays;
    return { dateMode, classDays, startsOn: classDays[0], endsOn: classDays[classDays.length - 1] };
  }
  const startsOn = input.has('startsOn') || !current ? input.date('startsOn', 'o início da edição', { required: true })! : current.startsOn;
  const endsOn = input.has('endsOn') || !current ? input.date('endsOn', 'o fim da edição', { required: true })! : current.endsOn;
  checkPeriod(startsOn, endsOn);
  return { dateMode, classDays: [], startsOn, endsOn };
}

export async function createEdition(db: Db, user: AuthUser, courseId: string, body: unknown): Promise<EditionView> {
  const input = new Input(body);
  const name = input.text('name', 'o nome da edição', { required: true, max: 120 })!;
  const { dateMode, classDays, startsOn, endsOn } = readDates(input);
  const modalitySent = input.oneOf('modality', 'modalidade', MODALITIES);
  const optional = OPTIONAL_FIELDS.map((f) => ({ ...f, value: f.read(input) }));

  return db.tx(async (tx) => {
    const [course] = await tx.query<{ active: boolean; default_modality: Modality | null }>(
      'select active, default_modality from public.courses where id = $1 and deleted_at is null',
      [courseId]
    );
    if (!course) throw new UserError('curso não encontrado', 404, 'not_found');
    if (!course.active) throw new UserError('o curso está desativado — reative-o para criar edições', 409, 'course_inactive');
    const modality = modalitySent ?? course.default_modality;
    if (!modality) throw new UserError('informe a modalidade (o curso não tem modalidade padrão)', 422, 'invalid_field');

    const days = dateMode === 'days' ? classDays : null;
    const params: unknown[] = [courseId, name, startsOn, endsOn, modality, user.id, dateMode, days, ...optional.map((f) => f.value)];
    const [{ id }] = await tx.query<{ id: string }>(
      `insert into public.editions (course_id, name, starts_on, ends_on, modality, created_by, date_mode, class_days,
                                    ${optional.map((f) => f.column).join(', ')})
       values ($1, $2, $3::date, $4::date, $5::public.modality, $6, $7, $8::date[], ${optional.map((_, i) => `$${i + 9}`).join(', ')})
       returning id`,
      params
    );
    await audit(tx, user, 'edition.create', 'edition', id, { courseId, name, startsOn, endsOn, dateMode, ...(days ? { classDays: days } : {}) });
    return getEdition(tx, id);
  });
}

export async function updateEdition(db: Db, user: AuthUser, id: string, body: unknown): Promise<EditionView> {
  const input = new Input(body);
  return db.tx(async (tx) => {
    const current = await getEdition(tx, id);
    const sets: string[] = [];
    const params: unknown[] = [id];
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const set = (field: string, column: string, from: unknown, to: unknown, cast = '') => {
      if (from === to) return;
      params.push(to);
      sets.push(`${column} = $${params.length}${cast}`);
      changes[field] = { from, to };
    };

    if (input.has('name')) {
      set('name', 'name', current.name, input.text('name', 'o nome da edição', { required: true, max: 120 }));
    }
    const { dateMode, classDays, startsOn, endsOn } = readDates(input, current);
    set('dateMode', 'date_mode', current.dateMode, dateMode);
    // compared as text: the same days are no change
    if (current.classDays.join() !== classDays.join()) {
      params.push(dateMode === 'days' ? classDays : null);
      sets.push(`class_days = $${params.length}::date[]`);
      changes.classDays = { from: current.classDays, to: classDays };
    }
    set('startsOn', 'starts_on', current.startsOn, startsOn, '::date');
    set('endsOn', 'ends_on', current.endsOn, endsOn, '::date');
    if (input.has('modality')) {
      set('modality', 'modality', current.modality, input.oneOf('modality', 'modalidade', MODALITIES, { required: true }), '::public.modality');
    }
    for (const f of OPTIONAL_FIELDS) {
      if (input.has(f.field)) set(f.field, f.column, current[f.field], f.read(input));
    }

    if (sets.length === 0) return current;
    await tx.query(`update public.editions set ${sets.join(', ')} where id = $1`, params);
    await audit(tx, user, 'edition.update', 'edition', id, changes);
    return getEdition(tx, id);
  });
}

/** Close (no more imports) or reopen an edition. */
export async function setEditionStatus(
  db: Db,
  user: AuthUser,
  id: string,
  status: 'open' | 'closed'
): Promise<EditionView> {
  return db.tx(async (tx) => {
    const current = await getEdition(tx, id);
    if (current.status === status) {
      throw new UserError(status === 'closed' ? 'a edição já está encerrada' : 'a edição já está aberta', 409, 'unchanged');
    }
    await tx.query('update public.editions set status = $2::public.edition_status where id = $1', [id, status]);
    await audit(tx, user, status === 'closed' ? 'edition.close' : 'edition.reopen', 'edition', id, {
      name: current.name,
    });
    return getEdition(tx, id);
  });
}
