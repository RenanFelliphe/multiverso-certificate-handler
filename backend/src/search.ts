// search.ts
// Global search (docs/cursos-alunos-dashboards/design.md §9.1): students
// (name and aliases), courses, editions and verification codes, tolerant
// to accents, case and small typos (trigram over the treated name).
// Results grouped by type, a few of each, best match first. Deleted items
// (and what they hide) never show up.
//
//   GET /api/search?q=…

import { codeKey } from './certificates/service';
import type { Db } from './db';
import { courseKey, formatPersonName, nameKey } from './nameNormalizer';

export interface SearchResults {
  q: string;
  students: { id: string; name: string; detail: string | null; via: string | null }[];
  courses: { id: string; name: string; active: boolean }[];
  editions: { id: string; name: string; courseId: string; courseName: string; status: 'open' | 'closed' }[];
  certificates: {
    id: string;
    code: string;
    studentName: string;
    courseName: string;
    editionName: string;
    status: string;
  }[];
}

const LIMIT = 6;
/** Below this, a trigram match is noise. */
const SIMILARITY = 0.35;

export async function search(db: Db, rawQuery: unknown): Promise<SearchResults> {
  const q = typeof rawQuery === 'string' ? rawQuery.trim().slice(0, 120) : '';
  const empty: SearchResults = { q, students: [], courses: [], editions: [], certificates: [] };
  const key = nameKey(q);
  const cKey = courseKey(q);
  const code = codeKey(q);
  if (q.length < 2) return empty;

  const students = key
    ? await db.query<{ id: string; name: string; email: string | null; city: string | null; via: string | null }>(
        `select s.id, s.name, s.email, s.city, m.via
           from (
             select x.student_id, max(x.score) as score, (array_agg(x.via order by x.score desc))[1] as via
               from (
                 select st.id as student_id,
                        greatest(extensions.word_similarity($1, st.name_key),
                                 case when st.name_key like '%' || $1 || '%' then 1 else 0 end) as score,
                        null::text as via
                   from public.students st
                  where st.deleted_at is null
                    and (st.name_key like '%' || $1 || '%' or extensions.word_similarity($1, st.name_key) > ${SIMILARITY})
                 union all
                 select a.student_id,
                        greatest(extensions.word_similarity($1, a.name_key),
                                 case when a.name_key like '%' || $1 || '%' then 1 else 0 end),
                        a.name_key
                   from public.student_aliases a
                  where a.name_key like '%' || $1 || '%' or extensions.word_similarity($1, a.name_key) > ${SIMILARITY}
               ) x
              group by x.student_id
           ) m
           join public.students s on s.id = m.student_id and s.deleted_at is null
          order by m.score desc, s.name_key, s.homonym_seq
          limit ${LIMIT}`,
        [key]
      )
    : [];

  const courses = cKey
    ? await db.query<{ id: string; name: string; active: boolean }>(
        `select c.id, c.name, c.active
           from public.courses c
          where c.deleted_at is null
            and (c.name_key like '%' || $1 || '%' or extensions.word_similarity($1, c.name_key) > ${SIMILARITY})
          order by (c.name_key like '%' || $1 || '%') desc, extensions.word_similarity($1, c.name_key) desc, c.name_key
          limit ${LIMIT}`,
        [cKey]
      )
    : [];

  // Edition names are free text ("Turma Nov/2026"): compared lowercased without accents.
  const editions = cKey
    ? await db.query<{ id: string; name: string; course_id: string; course_name: string; status: 'open' | 'closed' }>(
        `select e.id, e.name, e.course_id, c.name as course_name, e.status
           from public.editions e
           join public.courses c on c.id = e.course_id and c.deleted_at is null
          where e.deleted_at is null
            and (lower(e.name) like '%' || lower($1) || '%' or extensions.word_similarity($2, lower(e.name)) > ${SIMILARITY})
          order by (lower(e.name) like '%' || lower($1) || '%') desc,
                   extensions.word_similarity($2, lower(e.name)) desc, e.starts_on desc
          limit ${LIMIT}`,
        [q, cKey]
      )
    : [];

  // Codes: XXXX-XXXX; from 4 characters on, partial matches too.
  const certificates =
    code.length >= 4
      ?await db.query<{
          id: string;
          code: string;
          student_name: string;
          course_name: string;
          edition_name: string;
          status: string;
        }>(
          `select v.id, v.verification_code as code, v.student_name, v.course_name, v.edition_name, v.status
             from public.certificates_overview v
            where not v.hidden_by_deletion and replace(v.verification_code, '-', '') like '%' || $1 || '%'
            order by (replace(v.verification_code, '-', '') = $1) desc, v.created_at desc
            limit ${LIMIT}`,
          [code]
        )
      : [];

  return {
    q,
    students: students.map((s) => ({
      id: s.id,
      name: s.name,
      detail: s.email ?? s.city,
      // matched by the name of a merged student
      via: s.via ? formatPersonName(s.via) : null,
    })),
    courses,
    editions: editions.map((e) => ({ id: e.id, name: e.name, courseId: e.course_id, courseName: e.course_name, status: e.status })),
    certificates: certificates.map((c) => ({
      id: c.id,
      code: c.code,
      studentName: c.student_name,
      courseName: c.course_name,
      editionName: c.edition_name,
      status: c.status,
    })),
  };
}
