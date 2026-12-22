// catalog/indicators.ts
// Indicators of the course page and of each edition
// (docs/cursos-alunos-dashboards/design.md §4, §7.1):
//
//   - concluinte = certificate not canceled; signed counted apart;
//   - certified hours = sum of effective_hours of the signed ones;
//   - goal × done: concluintes in the year ÷ annual goal (course) and
//     concluintes ÷ goal (edition);
//   - completion rate: concluintes ÷ enrolled (only when the edition
//     informs the enrolled count; otherwise "no data", never 0%);
//   - time to signature: average days between completion and signature.
//
// Certificates hidden by a deletion don't count.

import type { Db } from '../db';

export interface StatusCounts {
  pending: number;
  inSigning: number;
  signed: number;
  canceled: number;
}

export interface Indicators {
  /** Concluintes (not canceled). */
  certificates: number;
  students: number;
  byStatus: StatusCounts;
  signedHours: number;
  /** Average days from completion to signature; null without signed ones. */
  daysToSign: number | null;
}

export interface CourseIndicators extends Indicators {
  year: number;
  /** Concluintes with completion in the current year, against the annual goal. */
  yearCertificates: number;
  annualGoal: number | null;
}

export interface EditionIndicators extends Indicators {
  goal: number | null;
  enrolled: number | null;
  /** concluintes ÷ enrolled, 0–1; null when the enrolled count isn't informed. */
  completionRate: number | null;
}

interface Row {
  key: string;
  certificates: number;
  students: number;
  pending: number;
  in_signing: number;
  signed: number;
  canceled: number;
  signed_hours: number | null;
  days_to_sign: number | null;
  year_certificates: number;
}

const AGGREGATES = `
  count(*) filter (where v.status <> 'canceled')::int as certificates,
  count(distinct v.student_id) filter (where v.status <> 'canceled')::int as students,
  count(*) filter (where v.status = 'pending')::int as pending,
  count(*) filter (where v.status = 'in_signing')::int as in_signing,
  count(*) filter (where v.status = 'signed')::int as signed,
  count(*) filter (where v.status = 'canceled')::int as canceled,
  coalesce(sum(v.effective_hours) filter (where v.status = 'signed'), 0)::float8 as signed_hours,
  avg(v.signed_at::date - v.completion_date) filter (where v.status = 'signed')::float8 as days_to_sign,
  count(*) filter (where v.status <> 'canceled' and extract(year from v.completion_date) = $2)::int as year_certificates`;

function indicators(row: Row | undefined): Indicators {
  return {
    certificates: row?.certificates ?? 0,
    students: row?.students ?? 0,
    byStatus: {
      pending: row?.pending ?? 0,
      inSigning: row?.in_signing ?? 0,
      signed: row?.signed ?? 0,
      canceled: row?.canceled ?? 0,
    },
    signedHours: Number(row?.signed_hours ?? 0),
    daysToSign: row?.days_to_sign === null || row?.days_to_sign === undefined ? null : Math.round(Number(row.days_to_sign) * 10) / 10,
  };
}

export async function courseIndicators(db: Db, courseId: string, year = new Date().getFullYear()): Promise<CourseIndicators> {
  const [row] = await db.query<Row>(
    `select v.course_id as key, ${AGGREGATES}
       from public.certificates_overview v
      where v.course_id = $1 and not v.hidden_by_deletion
      group by v.course_id`,
    [courseId, year]
  );
  const [course] = await db.query<{ annual_goal: number | null }>('select annual_goal from public.courses where id = $1', [courseId]);
  return { ...indicators(row), year, yearCertificates: row?.year_certificates ?? 0, annualGoal: course?.annual_goal ?? null };
}

/** Indicators of every (not deleted) edition of the course, by edition id. */
export async function editionIndicators(db: Db, courseId: string): Promise<Record<string, EditionIndicators>> {
  const rows = await db.query<Row>(
    `select v.edition_id::text as key, ${AGGREGATES}
       from public.certificates_overview v
      where v.course_id = $1 and not v.hidden_by_deletion
      group by v.edition_id`,
    [courseId, new Date().getFullYear()]
  );
  const editions = await db.query<{ id: string; goal: number | null; enrolled_count: number | null }>(
    'select id, goal, enrolled_count from public.editions where course_id = $1 and deleted_at is null',
    [courseId]
  );
  const byEdition = new Map(rows.map((r) => [r.key, r]));
  return Object.fromEntries(
    editions.map((e) => {
      const base = indicators(byEdition.get(e.id));
      const enrolled = e.enrolled_count && e.enrolled_count > 0 ? e.enrolled_count : null;
      return [
        e.id,
        { ...base, goal: e.goal, enrolled: e.enrolled_count, completionRate: enrolled ? base.certificates / enrolled : null },
      ];
    })
  );
}
