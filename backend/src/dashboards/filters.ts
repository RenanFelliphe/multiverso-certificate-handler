// dashboards/filters.ts
// Filters shared by the dashboards (docs/cursos-alunos-dashboards/design.md
// §7): period (completion date), course, edition, and the course
// attributes origin, program, area, level, plus the edition modality.
//
// Default period: the current calendar year. `from`/`to` present but
// empty = open end (e.g. `from=&to=` = every date).
//
// The SQL fragment is written against these aliases:
//   v  = public.certificates_overview   co = public.courses
//   e  = public.editions                s  = public.students
// Deleted students, courses and editions never count (design §7, §10.1).

import { isoDate, isUuid, queryText } from '../catalog/input';
import { UserError } from '../errors';

export const MODALITIES = ['in_person', 'live_online', 'self_paced', 'hybrid'] as const;
export const LEVELS = ['introductory', 'intermediate', 'advanced'] as const;

export interface DashboardFilters {
  from: string | null;
  to: string | null;
  course: string | null;
  edition: string | null;
  source: string | null;
  program: string | null;
  area: string | null;
  level: string | null;
  modality: string | null;
}

function id(query: Record<string, unknown>, field: string, label: string): string | null {
  const value = queryText(query, field);
  if (!value) return null;
  if (!isUuid(value)) throw new UserError(`${label} inválido(a)`, 422, 'invalid_field');
  return value;
}

function date(query: Record<string, unknown>, field: string, fallback: string): string | null {
  if (!(field in query)) return fallback;
  const value = queryText(query, field);
  if (!value) return null;
  const valid = isoDate(value);
  if (!valid) throw new UserError(`data inválida em "${field}" (use AAAA-MM-DD)`, 422, 'invalid_field');
  return valid;
}

function oneOf(query: Record<string, unknown>, field: string, allowed: readonly string[]): string | null {
  const value = queryText(query, field);
  if (!value) return null;
  if (!allowed.includes(value)) throw new UserError(`valor inválido em "${field}"`, 422, 'invalid_field');
  return value;
}

export function dashboardFilters(query: Record<string, unknown>, today = new Date()): DashboardFilters {
  const year = today.getFullYear();
  const filters: DashboardFilters = {
    from: date(query, 'from', `${year}-01-01`),
    to: date(query, 'to', `${year}-12-31`),
    course: id(query, 'course', 'curso'),
    edition: id(query, 'edition', 'edição'),
    source: id(query, 'source', 'origem'),
    program: id(query, 'program', 'programa'),
    area: id(query, 'area', 'área'),
    level: oneOf(query, 'level', LEVELS),
    modality: oneOf(query, 'modality', MODALITIES),
  };
  if (filters.from && filters.to && filters.to < filters.from) {
    throw new UserError('o fim do período não pode ser antes do início', 422, 'invalid_field');
  }
  return filters;
}

/**
 * `where` conditions (joined by `and`) and their parameters, numbered from
 * `$start`. Always excludes what a deletion hides.
 */
export function filterSql(f: DashboardFilters, start = 1): { where: string; params: unknown[] } {
  const conditions = ['not v.hidden_by_deletion'];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    conditions.push(sql.replace('?', `$${start + params.length - 1}`));
  };
  if (f.from) add('v.completion_date >= ?::date', f.from);
  if (f.to) add('v.completion_date <= ?::date', f.to);
  if (f.course) add('v.course_id = ?::uuid', f.course);
  if (f.edition) add('v.edition_id = ?::uuid', f.edition);
  if (f.source) add('co.source_id = ?::uuid', f.source);
  if (f.program) add('co.program_id = ?::uuid', f.program);
  if (f.area) add('co.subject_area_id = ?::uuid', f.area);
  if (f.level) add('co.level = ?::public.course_level', f.level);
  if (f.modality) add('e.modality = ?::public.modality', f.modality);
  return { where: conditions.join(' and '), params };
}

/** The filtered certificates (every status) as a CTE body. */
export function filteredCertificates(f: DashboardFilters): { sql: string; params: unknown[] } {
  const { where, params } = filterSql(f);
  return {
    sql: `select v.*, co.source_id, co.program_id, co.subject_area_id, co.level, co.annual_goal,
                 e.modality, e.city as edition_city, e.goal as edition_goal, e.enrolled_count, e.starts_on, e.ends_on
            from public.certificates_overview v
            join public.courses co on co.id = v.course_id
            join public.editions e on e.id = v.edition_id
           where ${where}`,
    params,
  };
}
