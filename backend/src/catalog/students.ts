// catalog/students.ts
// Students: list/search and editing of their data
// (docs/cursos-alunos-dashboards/design.md §5–§6, docs/banco-de-dados/design.md §7).
//
// Students are created by the import (M5), never by hand: the identity is
// the treated name (name_key + homonym_seq). Here the name, e-mail and
// optional attributes can be corrected. Renaming to the name of another
// student makes this one the next homonym — and the answer warns, since
// it may be the same person (merging comes with the student page).

import type { AuthUser } from '../auth';
import { audit } from '../audit';
import type { Db } from '../db';
import { UserError } from '../errors';
import { formatPersonName, nameKey } from '../nameNormalizer';
import {
  parseBirthDate,
  parseCity,
  parseEducationLevel,
  parseGender,
  parsePhone,
  parseState,
  type EducationLevel,
  type Gender,
  type Parsed,
} from '../studentAttributes';
import { Input, isUuid, pagination, queryText } from './input';

export interface StudentSummary {
  id: string;
  name: string;
  email: string | null;
  city: string | null;
  state: string | null;
  homonymSeq: number;
  /** Other (not deleted) students with the same treated name. */
  homonyms: number;
  certificates: number;
  courses: number;
  createdAt: string;
}

export interface StudentCertificate {
  id: string;
  courseId: string;
  courseName: string;
  editionId: string;
  editionName: string;
  status: 'pending' | 'in_signing' | 'signed' | 'canceled';
  verificationCode: string;
  completionDate: string;
  hours: number;
}

export interface StudentView extends StudentSummary {
  phone: string | null;
  birthDate: string | null;
  gender: Gender | null;
  educationLevel: EducationLevel | null;
  aliases: string[];
  certificateList: StudentCertificate[];
  updatedAt: string;
}

interface StudentRow {
  id: string;
  name: string;
  name_key: string;
  email: string | null;
  city: string | null;
  state: string | null;
  phone: string | null;
  birth_date: string | null;
  gender: Gender | null;
  education_level: EducationLevel | null;
  homonym_seq: number;
  homonyms: number;
  certificates: number;
  courses: number;
  created_at: Date | string;
  updated_at: Date | string;
}

const iso = (value: Date | string) => (value instanceof Date ? value.toISOString() : String(value));

const SELECT = `
  select s.id, s.name, s.name_key, s.email, s.city, s.state, s.phone, s.birth_date::text as birth_date,
         s.gender, s.education_level, s.homonym_seq,
         (select count(*)::int from public.students o
           where o.name_key = s.name_key and o.id <> s.id and o.deleted_at is null) as homonyms,
         (select count(*)::int from public.certificates_overview v
           where v.student_id = s.id and v.status <> 'canceled' and not v.hidden_by_deletion) as certificates,
         (select count(distinct v.course_id)::int from public.certificates_overview v
           where v.student_id = s.id and v.status <> 'canceled' and not v.hidden_by_deletion) as courses,
         s.created_at, s.updated_at
    from public.students s
   where s.deleted_at is null`;

function summary(row: StudentRow): StudentSummary {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    city: row.city,
    state: row.state,
    homonymSeq: row.homonym_seq,
    homonyms: row.homonyms,
    certificates: row.certificates,
    courses: row.courses,
    createdAt: iso(row.created_at),
  };
}

export interface StudentPage {
  items: StudentSummary[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Search by name (also the names of merged students) or e-mail; filters
 * by course and edition (students with a non-canceled certificate there).
 */
export async function listStudents(db: Db, query: Record<string, unknown>): Promise<StudentPage> {
  const { page, pageSize, offset } = pagination(query);
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: (n: string) => string, value: unknown) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };

  const q = queryText(query, 'q');
  if (q) {
    const key = nameKey(q);
    const email = q.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`);
    params.push(key, email);
    const k = `$${params.length - 1}`;
    const e = `$${params.length}`;
    where.push(
      `((${k} <> '' and (s.name_key like '%' || ${k} || '%' or exists (
           select 1 from public.student_aliases a where a.student_id = s.id and a.name_key like '%' || ${k} || '%')))
        or s.email like '%' || ${e} || '%')`
    );
  }
  const course = queryText(query, 'course');
  if (isUuid(course)) {
    add(
      (n) => `exists (select 1 from public.certificates c join public.editions e on e.id = c.edition_id
                       where c.student_id = s.id and c.course_id = ${n} and c.status <> 'canceled' and e.deleted_at is null)`,
      course
    );
  }
  const edition = queryText(query, 'edition');
  if (isUuid(edition)) {
    add(
      (n) => `exists (select 1 from public.certificates c
                       where c.student_id = s.id and c.edition_id = ${n} and c.status <> 'canceled')`,
      edition
    );
  }

  const filter = where.map((w) => ` and ${w}`).join('');
  const [{ total }] = await db.query<{ total: number }>(
    `select count(*)::int as total from public.students s where s.deleted_at is null${filter}`,
    params
  );
  const rows = await db.query<StudentRow>(
    `${SELECT}${filter} order by s.name_key, s.homonym_seq limit ${pageSize} offset ${offset}`,
    params
  );
  return { items: rows.map(summary), total, page, pageSize };
}

export async function getStudent(db: Db, id: string): Promise<StudentView> {
  const [row] = await db.query<StudentRow>(`${SELECT} and s.id = $1`, [id]);
  if (!row) throw new UserError('aluno não encontrado', 404, 'not_found');
  const aliases = await db.query<{ name_key: string }>(
    'select name_key from public.student_aliases where student_id = $1 order by name_key',
    [id]
  );
  const certificates = await db.query<{
    id: string;
    course_id: string;
    course_name: string;
    edition_id: string;
    edition_name: string;
    status: StudentCertificate['status'];
    verification_code: string;
    completion_date: string;
    hours: number;
  }>(
    `select v.id, v.course_id, v.course_name, v.edition_id, v.edition_name, v.status, v.verification_code,
            v.completion_date::text as completion_date, v.effective_hours::float8 as hours
       from public.certificates_overview v
      where v.student_id = $1 and not v.hidden_by_deletion
      order by v.completion_date desc, v.created_at desc`,
    [id]
  );
  return {
    ...summary(row),
    phone: row.phone,
    birthDate: row.birth_date,
    gender: row.gender,
    educationLevel: row.education_level,
    aliases: aliases.map((a) => formatPersonName(a.name_key)),
    certificateList: certificates.map((c) => ({
      id: c.id,
      courseId: c.course_id,
      courseName: c.course_name,
      editionId: c.edition_id,
      editionName: c.edition_name,
      status: c.status,
      verificationCode: c.verification_code,
      completionDate: c.completion_date,
      hours: Number(c.hours),
    })),
    updatedAt: iso(row.updated_at),
  };
}

// ---------------------------------------------------------------------

const ATTRIBUTES: {
  field: keyof StudentView;
  column: string;
  label: string;
  parse: (raw: unknown) => Parsed<string>;
  cast?: string;
}[] = [
  { field: 'city', column: 'city', label: 'cidade', parse: parseCity },
  { field: 'state', column: 'state', label: 'UF', parse: parseState },
  { field: 'phone', column: 'phone', label: 'telefone', parse: parsePhone },
  { field: 'birthDate', column: 'birth_date', label: 'data de nascimento', parse: (raw) => parseBirthDate(raw), cast: '::date' },
  { field: 'gender', column: 'gender', label: 'gênero', parse: parseGender, cast: '::public.gender' },
  {
    field: 'educationLevel',
    column: 'education_level',
    label: 'escolaridade',
    parse: parseEducationLevel,
    cast: '::public.education_level',
  },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface StudentUpdateResult {
  student: StudentView;
  /** e.g. the new name belongs to another student (possible duplicate). */
  warnings: string[];
}

export async function updateStudent(db: Db, user: AuthUser, id: string, body: unknown): Promise<StudentUpdateResult> {
  const input = new Input(body);
  return db.tx(async (tx) => {
    const current = await getStudent(tx, id);
    const [{ name_key: currentKey }] = await tx.query<{ name_key: string }>(
      'select name_key from public.students where id = $1',
      [id]
    );
    const sets: string[] = [];
    const params: unknown[] = [id];
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const warnings: string[] = [];
    const set = (column: string, value: unknown, cast = '') => {
      params.push(value);
      sets.push(`${column} = $${params.length}${cast}`);
    };

    if (input.has('name')) {
      const raw = input.text('name', 'o nome do aluno', { required: true, max: 200 })!;
      const key = nameKey(raw);
      const name = formatPersonName(raw);
      if (!key) throw new UserError('o nome do aluno precisa ter letras', 422, 'invalid_field');
      if (name !== current.name) {
        set('name', name);
        changes.name = { from: current.name, to: name };
      }
      if (key !== currentKey) {
        // Same treated name as someone else → next homonym number.
        const [{ next, others }] = await tx.query<{ next: number; others: number }>(
          `select coalesce(max(homonym_seq), 0)::int + 1 as next,
                  count(*) filter (where deleted_at is null)::int as others
             from public.students where name_key = $1 and id <> $2`,
          [key, id]
        );
        set('name_key', key);
        set('homonym_seq', next);
        if (others > 0) {
          warnings.push(
            `já existe ${others === 1 ? 'outro aluno' : `${others} alunos`} com o nome "${name}" — ` +
              'se for a mesma pessoa, os cadastros poderão ser mesclados na página do aluno'
          );
        }
      }
    }

    if (input.has('email')) {
      const email = input.text('email', 'e-mail', { max: 200 })?.toLowerCase() ?? null;
      if (email && !EMAIL.test(email)) throw new UserError('e-mail inválido', 422, 'invalid_field');
      if (email !== current.email) {
        set('email', email);
        changes.email = { from: current.email, to: email };
      }
    }

    for (const attr of ATTRIBUTES) {
      if (!input.has(attr.field)) continue;
      const parsed = attr.parse(input.raw(attr.field));
      if (parsed.invalid) throw new UserError(`${attr.label}: valor não reconhecido`, 422, 'invalid_field');
      if (parsed.value === current[attr.field]) continue;
      set(attr.column, parsed.value, attr.cast);
      // LGPD: phone and birth date don't go into the audit log, only the fact they changed.
      const sensitive = attr.column === 'phone' || attr.column === 'birth_date';
      changes[attr.field] = sensitive ? { from: '…', to: '…' } : { from: current[attr.field], to: parsed.value };
    }

    if (sets.length === 0) return { student: current, warnings };
    await tx.query(`update public.students set ${sets.join(', ')} where id = $1`, params);
    await audit(tx, user, 'student.update', 'student', id, changes);
    return { student: await getStudent(tx, id), warnings };
  });
}
