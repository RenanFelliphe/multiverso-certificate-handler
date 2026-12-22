// dashboards/home.ts
// The start screen's pending items (plan C10; docs/cursos-alunos-dashboards/design.md §8):
//
//   - signing batches awaiting signature for more than N days
//     (BATCH_STALE_DAYS, default 7);
//   - pending certificates by course/edition (ready for a batch);
//   - recent imports (last IMPORT_RECENT_DAYS days) with rows that didn't
//     receive or with manual decisions;
//   - open editions whose period already ended (suggests closing them).
//
// Each block brings at most `limit` items plus its total. Deleted
// students, courses and editions don't count.

import type { Db } from '../db';

export interface HomeOptions {
  staleBatchDays: number;
  now?: Date;
  limit?: number;
}

/** How far back "recent imports" go. */
export const IMPORT_RECENT_DAYS = 30;

export interface HomeView {
  staleBatchDays: number;
  staleBatches: {
    total: number;
    items: { id: string; number: number; certificates: number; createdAt: string; days: number }[];
  };
  /** Batches awaiting signature within the deadline (not late yet). */
  awaitingBatches: number;
  pending: {
    total: number;
    editions: number;
    items: { courseId: string; courseName: string; editionId: string; editionName: string; count: number; oldest: string }[];
  };
  imports: {
    total: number;
    items: {
      id: string;
      fileName: string;
      createdAt: string;
      importedBy: string | null;
      totalRows: number;
      accepted: number;
      notReceived: number;
      manual: number;
    }[];
  };
  editionsToClose: {
    total: number;
    items: { id: string; name: string; courseId: string; courseName: string; endsOn: string; pending: number }[];
  };
}

export async function homeView(db: Db, options: HomeOptions): Promise<HomeView> {
  const now = options.now ?? new Date();
  const limit = options.limit ?? 8;
  const staleSince = new Date(now.getTime() - options.staleBatchDays * 86_400_000).toISOString();
  const importsSince = new Date(now.getTime() - IMPORT_RECENT_DAYS * 86_400_000).toISOString();
  const today = now.toISOString().slice(0, 10);

  const [batches, [awaiting], pending, imports, editions] = await Promise.all([
    db.query<{ id: string; number: number; certificate_count: number; created_at: Date | string; total: number }>(
      `select id, number, certificate_count, created_at, count(*) over ()::int as total
         from public.signing_batches
        where status = 'awaiting_signature' and created_at < $1::timestamptz
        order by created_at limit $2`,
      [staleSince, limit]
    ),
    db.query<{ count: number }>(
      `select count(*)::int as count from public.signing_batches where status = 'awaiting_signature' and created_at >= $1::timestamptz`,
      [staleSince]
    ),
    db.query<{
      course_id: string;
      course_name: string;
      edition_id: string;
      edition_name: string;
      count: number;
      oldest: Date | string;
      total: number;
      editions: number;
    }>(
      `select course_id, course_name, edition_id, edition_name, count(*)::int as count, min(created_at) as oldest,
              sum(count(*)) over ()::int as total, count(*) over ()::int as editions
         from public.certificates_overview
        where status = 'pending' and not hidden_by_deletion
        group by course_id, course_name, edition_id, edition_name
        order by min(created_at), course_name, edition_name limit $1`,
      [limit]
    ),
    db.query<{
      id: string;
      file_name: string;
      created_at: Date | string;
      imported_by: string | null;
      total_rows: number;
      accepted_rows: number;
      rejected_rows: number;
      manual: number;
      total: number;
    }>(
      `select i.id, i.file_name, i.created_at, p.full_name as imported_by, i.total_rows, i.accepted_rows, i.rejected_rows,
              coalesce(jsonb_array_length(case when jsonb_typeof(i.selection -> 'manual') = 'array' then i.selection -> 'manual' end), 0)::int as manual,
              count(*) over ()::int as total
         from public.imports i
         left join public.profiles p on p.id = i.imported_by
        where i.created_at >= $1::timestamptz
          and (i.rejected_rows > 0
               or coalesce(jsonb_array_length(case when jsonb_typeof(i.selection -> 'manual') = 'array' then i.selection -> 'manual' end), 0) > 0)
        order by i.created_at desc limit $2`,
      [importsSince, limit]
    ),
    db.query<{ id: string; name: string; course_id: string; course_name: string; ends_on: string; pending: number; total: number }>(
      `select e.id, e.name, e.course_id, co.name as course_name, e.ends_on::text as ends_on,
              (select count(*) from public.certificates c join public.students s on s.id = c.student_id
                where c.edition_id = e.id and c.status = 'pending' and s.deleted_at is null)::int as pending,
              count(*) over ()::int as total
         from public.editions e
         join public.courses co on co.id = e.course_id
        where e.status = 'open' and e.ends_on < $1::date and e.deleted_at is null and co.deleted_at is null
        order by e.ends_on, co.name, e.name limit $2`,
      [today, limit]
    ),
  ]);

  const iso = (v: Date | string) => new Date(v).toISOString();
  return {
    staleBatchDays: options.staleBatchDays,
    staleBatches: {
      total: batches[0]?.total ?? 0,
      items: batches.map((b) => ({
        id: b.id,
        number: b.number,
        certificates: b.certificate_count,
        createdAt: iso(b.created_at),
        days: Math.floor((now.getTime() - new Date(b.created_at).getTime()) / 86_400_000),
      })),
    },
    awaitingBatches: awaiting?.count ?? 0,
    pending: {
      total: pending[0]?.total ?? 0,
      editions: pending[0]?.editions ?? 0,
      items: pending.map((p) => ({
        courseId: p.course_id,
        courseName: p.course_name,
        editionId: p.edition_id,
        editionName: p.edition_name,
        count: p.count,
        oldest: iso(p.oldest),
      })),
    },
    imports: {
      total: imports[0]?.total ?? 0,
      items: imports.map((i) => ({
        id: i.id,
        fileName: i.file_name,
        createdAt: iso(i.created_at),
        importedBy: i.imported_by,
        totalRows: i.total_rows,
        accepted: i.accepted_rows,
        notReceived: i.rejected_rows,
        manual: i.manual,
      })),
    },
    editionsToClose: {
      total: editions[0]?.total ?? 0,
      items: editions.map((e) => ({
        id: e.id,
        name: e.name,
        courseId: e.course_id,
        courseName: e.course_name,
        endsOn: e.ends_on,
        pending: e.pending,
      })),
    },
  };
}
