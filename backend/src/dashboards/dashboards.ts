// dashboards/dashboards.ts
// Course and student dashboards (plan C9; docs/cursos-alunos-dashboards/design.md §7).
// Plain queries over certificates_overview + indexes (design §11): no
// pre-aggregated tables.
//
// Definitions (design §7):
//   - concluinte = certificate not canceled; signed counted apart;
//   - certified hours = sum of effective_hours of the signed ones;
//   - goal × done: concluintes in the goal year ÷ annual goal (course) and
//     concluintes ÷ goal (edition);
//   - completion rate: concluintes ÷ enrolled, only over editions that
//     inform the enrolled count (otherwise null = "sem dados", never 0%);
//   - empty attribute = key null ("não informado" on screen).
//
// LGPD (design §5.1): only aggregates; phone never appears, birth date only
// as an age band.

import type { Db } from '../db';
import { filteredCertificates, type DashboardFilters } from './filters';

export interface Bucket {
  /** Id or code of the group; null = not informed. */
  key: string | null;
  label: string | null;
  /** Concluintes (courses dashboard) or unique students (students dashboard). */
  count: number;
  students?: number;
}

export interface Totals {
  certificates: number;
  students: number;
  byStatus: { pending: number; inSigning: number; signed: number; canceled: number };
  signedHours: number;
  daysToSign: number | null;
  courses: number;
  editions: number;
}

export interface CoursesDashboard {
  filters: DashboardFilters;
  goalYear: number;
  totals: Totals;
  /** concluintes ÷ enrolled over the editions that inform it; null without data. */
  completionRate: { rate: number | null; concluintes: number; enrolled: number; editions: number };
  /** By month (YYYY-MM): concluintes by completion month, signed by signature month. */
  byMonth: { month: string; concluintes: number; signed: number }[];
  byCourse: {
    id: string;
    name: string;
    concluintes: number;
    signed: number;
    students: number;
    signedHours: number;
    annualGoal: number | null;
    /** Concluintes in the goal year (same filters, period = the goal year). */
    goalDone: number;
  }[];
  byEdition: {
    id: string;
    name: string;
    courseId: string;
    courseName: string;
    startsOn: string;
    endsOn: string;
    concluintes: number;
    signed: number;
    goal: number | null;
    enrolled: number | null;
    completionRate: number | null;
  }[];
  distribution: {
    source: Bucket[];
    program: Bucket[];
    area: Bucket[];
    level: Bucket[];
    modality: Bucket[];
    city: Bucket[];
  };
}

export interface StudentsDashboard {
  filters: DashboardFilters;
  totals: { students: number; newStudents: number; multiCourse: number; withPending: number };
  /** Students by the month of their first certificate (only months in the period). */
  newByMonth: { month: string; students: number }[];
  topHours: { id: string; name: string; hours: number; certificates: number }[];
  topCourses: { id: string; name: string; certificates: number; students: number }[];
  state: Bucket[];
  city: Bucket[];
  ageBand: Bucket[];
  gender: Bucket[];
  education: Bucket[];
}

const num = (v: unknown) => Number(v ?? 0);
const round1 = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);

/** Most cities listed one by one; the rest are added up in "Outras". */
const TOP_CITIES = 15;

function goalYearOf(f: DashboardFilters): number {
  const ref = f.to ?? f.from;
  return ref ? Number(ref.slice(0, 4)) : new Date().getFullYear();
}

async function buckets(db: Db, base: { sql: string; params: unknown[] }, select: string, group: string, count: string) {
  const rows = await db.query<{ key: string | null; label: string | null; count: number; students: number }>(
    `with f as (${base.sql})
     select ${select}, ${count}
       from f ${group}`,
    base.params
  );
  return rows.map((r) => ({ key: r.key, label: r.label, count: num(r.count), students: r.students === undefined ? undefined : num(r.students) }));
}

/** Keeps the first `top` rows and adds the rest up under "Outras" (key "other"). */
function foldOthers(rows: Bucket[], top: number): Bucket[] {
  const named = rows.filter((r) => r.key !== null);
  const empty = rows.filter((r) => r.key === null);
  if (named.length <= top) return [...named, ...empty];
  const rest = named.slice(top);
  const other: Bucket = {
    key: 'other',
    label: `Outras (${rest.length})`,
    count: rest.reduce((sum, r) => sum + r.count, 0),
    students: rest.every((r) => r.students !== undefined) ? rest.reduce((sum, r) => sum + (r.students ?? 0), 0) : undefined,
  };
  return [...named.slice(0, top), other, ...empty];
}

export async function coursesDashboard(db: Db, f: DashboardFilters): Promise<CoursesDashboard> {
  const base = filteredCertificates(f);
  const goalYear = goalYearOf(f);
  const withF = (sql: string) => db.query<Record<string, unknown>>(`with f as (${base.sql}) ${sql}`, base.params);

  const [totals] = await withF(`
    select count(*) filter (where status <> 'canceled')::int as certificates,
           count(distinct student_id) filter (where status <> 'canceled')::int as students,
           count(*) filter (where status = 'pending')::int as pending,
           count(*) filter (where status = 'in_signing')::int as in_signing,
           count(*) filter (where status = 'signed')::int as signed,
           count(*) filter (where status = 'canceled')::int as canceled,
           coalesce(sum(effective_hours) filter (where status = 'signed'), 0)::float8 as signed_hours,
           avg(signed_at::date - completion_date) filter (where status = 'signed')::float8 as days_to_sign,
           count(distinct course_id) filter (where status <> 'canceled')::int as courses,
           count(distinct edition_id) filter (where status <> 'canceled')::int as editions
      from f`);

  const byMonth = await withF(`
    select month, sum(c)::int as concluintes, sum(sg)::int as signed
      from (select to_char(completion_date, 'YYYY-MM') as month, 1 as c, 0 as sg from f where status <> 'canceled'
            union all
            select to_char(signed_at, 'YYYY-MM'), 0, 1 from f where status = 'signed') x
     group by month order by month`);

  const byCourse = await withF(`
    select course_id as id, course_name as name, annual_goal,
           count(*) filter (where status <> 'canceled')::int as concluintes,
           count(*) filter (where status = 'signed')::int as signed,
           count(distinct student_id) filter (where status <> 'canceled')::int as students,
           coalesce(sum(effective_hours) filter (where status = 'signed'), 0)::float8 as signed_hours
      from f group by course_id, course_name, annual_goal
     order by concluintes desc, name`);

  // Goal × done: the same filters with the goal year as the period.
  const goalBase = filteredCertificates({ ...f, from: `${goalYear}-01-01`, to: `${goalYear}-12-31` });
  const goalRows = await db.query<{ id: string; done: number }>(
    `with f as (${goalBase.sql})
     select course_id as id, count(*) filter (where status <> 'canceled')::int as done from f group by course_id`,
    goalBase.params
  );
  const goalDone = new Map(goalRows.map((r) => [r.id, num(r.done)]));

  const byEdition = await withF(`
    select edition_id as id, edition_name as name, course_id, course_name,
           starts_on::text as starts_on, ends_on::text as ends_on, edition_goal as goal, enrolled_count as enrolled,
           count(*) filter (where status <> 'canceled')::int as concluintes,
           count(*) filter (where status = 'signed')::int as signed
      from f
     group by edition_id, edition_name, course_id, course_name, starts_on, ends_on, edition_goal, enrolled_count
     order by starts_on desc, course_name, edition_name`);

  const concluintes = `count(*) filter (where status <> 'canceled')::int as count,
                       count(distinct student_id) filter (where status <> 'canceled')::int as students`;
  const [source, program, area, level, modality, city] = await Promise.all([
    buckets(db, base, 'f.source_id::text as key, l.name as label', 'left join public.course_sources l on l.id = f.source_id group by f.source_id, l.name order by count desc, label', concluintes),
    buckets(db, base, 'f.program_id::text as key, l.name as label', 'left join public.programs l on l.id = f.program_id group by f.program_id, l.name order by count desc, label', concluintes),
    buckets(db, base, 'f.subject_area_id::text as key, l.name as label', 'left join public.subject_areas l on l.id = f.subject_area_id group by f.subject_area_id, l.name order by count desc, label', concluintes),
    buckets(db, base, 'f.level::text as key, null::text as label', 'group by f.level order by count desc', concluintes),
    buckets(db, base, 'f.modality::text as key, null::text as label', 'group by f.modality order by count desc', concluintes),
    buckets(db, base, `nullif(btrim(f.edition_city), '') as key, nullif(btrim(f.edition_city), '') as label`, `group by nullif(btrim(f.edition_city), '') order by count desc, key`, concluintes),
  ]);
  const nonEmpty = (rows: Bucket[]) => rows.filter((r) => r.count > 0);

  const editions = byEdition.map((r) => {
    const enrolled = r.enrolled === null ? null : num(r.enrolled);
    const done = num(r.concluintes);
    return {
      id: String(r.id),
      name: String(r.name),
      courseId: String(r.course_id),
      courseName: String(r.course_name),
      startsOn: String(r.starts_on),
      endsOn: String(r.ends_on),
      concluintes: done,
      signed: num(r.signed),
      goal: r.goal === null ? null : num(r.goal),
      enrolled,
      completionRate: enrolled && enrolled > 0 ? done / enrolled : null,
    };
  });
  const informed = editions.filter((e) => e.enrolled && e.enrolled > 0);
  const informedDone = informed.reduce((sum, e) => sum + e.concluintes, 0);
  const informedEnrolled = informed.reduce((sum, e) => sum + (e.enrolled ?? 0), 0);

  return {
    filters: f,
    goalYear,
    totals: {
      certificates: num(totals.certificates),
      students: num(totals.students),
      byStatus: { pending: num(totals.pending), inSigning: num(totals.in_signing), signed: num(totals.signed), canceled: num(totals.canceled) },
      signedHours: num(totals.signed_hours),
      daysToSign: round1(totals.days_to_sign),
      courses: num(totals.courses),
      editions: num(totals.editions),
    },
    completionRate: {
      rate: informedEnrolled > 0 ? informedDone / informedEnrolled : null,
      concluintes: informedDone,
      enrolled: informedEnrolled,
      editions: informed.length,
    },
    byMonth: byMonth.map((r) => ({ month: String(r.month), concluintes: num(r.concluintes), signed: num(r.signed) })),
    byCourse: byCourse.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      concluintes: num(r.concluintes),
      signed: num(r.signed),
      students: num(r.students),
      signedHours: num(r.signed_hours),
      annualGoal: r.annual_goal === null ? null : num(r.annual_goal),
      goalDone: goalDone.get(String(r.id)) ?? 0,
    })),
    byEdition: editions,
    distribution: {
      source: nonEmpty(source),
      program: nonEmpty(program),
      area: nonEmpty(area),
      level: nonEmpty(level),
      modality: nonEmpty(modality),
      city: foldOthers(nonEmpty(city), TOP_CITIES),
    },
  };
}

/** Age bands of design §7.2 (age on the completion date). */
export const AGE_BANDS = ['ate_17', '18_24', '25_34', '35_44', '45_59', '60_mais'] as const;

export async function studentsDashboard(db: Db, f: DashboardFilters): Promise<StudentsDashboard> {
  const base = filteredCertificates(f);
  // fs = one row per student of the period (not canceled), with the student's
  // attributes and the most recent completion date in the selection.
  const cte = `with f as (${base.sql}),
    fs as (
      select s.id, s.name, s.city, s.state, s.gender, s.education_level, s.birth_date,
             max(f.completion_date) as last_completion,
             count(distinct f.course_id)::int as courses
        from f join public.students s on s.id = f.student_id
       where f.status <> 'canceled'
       group by s.id
    )`;
  const q = (sql: string) => db.query<Record<string, unknown>>(`${cte} ${sql}`, base.params);

  // First certificate ever of each student of the selection (any course,
  // not canceled, not hidden): "novo" when it falls in the period.
  const n = base.params.length;
  const firstParams = [...base.params, f.from, f.to];
  const firstSql = `${cte},
    firsts as (
      select v.student_id, min(v.completion_date) as first
        from public.certificates_overview v
       where v.status <> 'canceled' and not v.hidden_by_deletion and v.student_id in (select id from fs)
       group by v.student_id
    ),
    news as (
      select * from firsts
       where ($${n + 1}::date is null or first >= $${n + 1}::date) and ($${n + 2}::date is null or first <= $${n + 2}::date)
    )`;

  const [[totals], [news], newByMonth, topHours, topCourses, state, city, ageBand, gender, education] = await Promise.all([
    db.query<Record<string, unknown>>(
      `${cte}
       select (select count(*) from fs)::int as students,
              (select count(*) from fs where courses >= 2)::int as multi_course,
              (select count(distinct student_id) from f where status in ('pending', 'in_signing'))::int as with_pending`,
      base.params
    ),
    db.query<Record<string, unknown>>(`${firstSql} select count(*)::int as count from news`, firstParams),
    db.query<Record<string, unknown>>(
      `${firstSql} select to_char(first, 'YYYY-MM') as month, count(*)::int as students from news group by month order by month`,
      firstParams
    ),
    q(`select f.student_id as id, s.name, coalesce(sum(f.effective_hours), 0)::float8 as hours, count(*)::int as certificates
         from f join public.students s on s.id = f.student_id
        where f.status = 'signed'
        group by f.student_id, s.name
        order by hours desc, s.name limit 20`),
    q(`select course_id as id, course_name as name, count(*)::int as certificates, count(distinct student_id)::int as students
         from f where status <> 'canceled'
        group by course_id, course_name order by certificates desc, name limit 15`),
    q(`select state as key, state as label, count(*)::int as count from fs group by state order by count desc, key`),
    q(`select case when city is null then null else city || coalesce(' / ' || state, '') end as key,
              case when city is null then null else city || coalesce(' / ' || state, '') end as label,
              count(*)::int as count
         from fs group by city, state order by count desc, key`),
    q(`select band as key, null::text as label, count(*)::int as count from (
         select case when birth_date is null then null
                     when age < 18 then 'ate_17' when age < 25 then '18_24' when age < 35 then '25_34'
                     when age < 45 then '35_44' when age < 60 then '45_59' else '60_mais' end as band
           from (select birth_date, extract(year from age(last_completion, birth_date))::int as age from fs) a
       ) b group by band`),
    q(`select gender::text as key, null::text as label, count(*)::int as count from fs group by gender order by count desc`),
    q(`select education_level::text as key, null::text as label, count(*)::int as count from fs group by education_level order by count desc`),
  ]);

  const toBuckets = (rows: Record<string, unknown>[]): Bucket[] =>
    rows.map((r) => ({ key: r.key === null ? null : String(r.key), label: r.label === null ? null : String(r.label), count: num(r.count) }));
  const nullLast = (rows: Bucket[]) => [...rows.filter((r) => r.key !== null), ...rows.filter((r) => r.key === null)];
  const bandOrder = (rows: Bucket[]) =>
    nullLast([...rows].sort((a, b) => AGE_BANDS.indexOf(a.key as never) - AGE_BANDS.indexOf(b.key as never)));

  return {
    filters: f,
    totals: {
      students: num(totals.students),
      newStudents: num(news.count),
      multiCourse: num(totals.multi_course),
      withPending: num(totals.with_pending),
    },
    newByMonth: newByMonth.map((r) => ({ month: String(r.month), students: num(r.students) })),
    topHours: topHours.map((r) => ({ id: String(r.id), name: String(r.name), hours: num(r.hours), certificates: num(r.certificates) })),
    topCourses: topCourses.map((r) => ({ id: String(r.id), name: String(r.name), certificates: num(r.certificates), students: num(r.students) })),
    state: nullLast(toBuckets(state)),
    city: foldOthers(toBuckets(city), TOP_CITIES),
    ageBand: bandOrder(toBuckets(ageBand)),
    gender: nullLast(toBuckets(gender)),
    education: nullLast(toBuckets(education)),
  };
}
