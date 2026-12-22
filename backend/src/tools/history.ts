// tools/history.ts
// Tool history (docs/ferramentas-pdf/design.md §7, plan F4).
//
// Every generator, split, merge and bulk-download job that finishes (or
// fails for good) becomes a row in public.tool_runs: tool, who, when, the
// settings to repeat it, metadata of the inputs (never the files) and a
// summary. The result file stays where the job put it
// (tool-outputs/jobs/{job_id}/result/…) for `retentionDays`; the daily
// routine removes it and marks `deleted_at`, the row stays ("expirado").
//
// Visible to admin and owner (every row).

import type { Db } from '../db';
import { isUuid, isoDate, pagination, queryText } from '../catalog/input';
import { UserError } from '../errors';
import type { FileStore } from '../fileStore';
import type { RunRecorder, ToolKind } from '../jobs/engine';

export const TOOL_KINDS: ToolKind[] = ['generate', 'split', 'merge', 'bulk_download'];
const DOWNLOAD_LINK_SECONDS = 60 * 60;

const iso = (v: Date | string | null): string | null => (v === null ? null : v instanceof Date ? v.toISOString() : new Date(v).toISOString());
const json = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T));

/** Writes tool_runs and links the job to it (processing_jobs.tool_run_id). */
export function dbRunRecorder(db: Db, retentionDays: number, now: () => number = Date.now): RunRecorder {
  return {
    async record(job, run, { result, error }) {
      const file = result?.file ?? null;
      const expires = new Date(now() + retentionDays * 86_400_000).toISOString();
      await db.tx(async (tx) => {
        const [row] = await tx.query<{ id: string }>(
          `insert into public.tool_runs
             (tool, settings, inputs, output_path, output_name, output_size, summary, created_by,
              created_at, expires_at, deleted_at, status, error, job_id)
           values ($1::public.tool_kind, $2::jsonb, $3::jsonb, $4, $5, $6, $7::jsonb, $8,
                   $9, $10, $11, $12, $13, $14)
           on conflict (job_id) where job_id is not null do nothing
           returning id`,
          [
            run.tool,
            JSON.stringify(run.settings),
            JSON.stringify(run.inputs),
            file?.path ?? null,
            file?.fileName ?? null,
            file?.size ?? null,
            JSON.stringify(run.summary),
            job.createdBy,
            new Date(now()).toISOString(),
            expires,
            // nothing to keep: the row is born "without file"
            file ? null : new Date(now()).toISOString(),
            result ? 'done' : 'failed',
            error,
            job.id,
          ]
        );
        if (row) await tx.query('update public.processing_jobs set tool_run_id = $2 where id = $1', [job.id, row.id]);
      });
    },
  };
}

export interface ToolRunView {
  id: string;
  tool: ToolKind;
  status: 'done' | 'failed';
  error: string | null;
  settings: Record<string, unknown>;
  inputs: Record<string, unknown>[];
  summary: Record<string, unknown>;
  output: { name: string; size: number } | null;
  /** The file was removed (or the run never had one). */
  expired: boolean;
  expiresAt: string;
  createdAt: string;
  createdBy: { id: string; name: string } | null;
  jobId: string | null;
}

interface RunRow {
  id: string;
  tool: ToolKind;
  status: 'done' | 'failed';
  error: string | null;
  settings: unknown;
  inputs: unknown;
  summary: unknown;
  output_path: string | null;
  output_name: string | null;
  output_size: string | number | null;
  expires_at: Date | string;
  deleted_at: Date | string | null;
  created_at: Date | string;
  created_by: string | null;
  creator_name: string | null;
  job_id: string | null;
}

const SELECT = `
  select r.id, r.tool, r.status, r.error, r.settings, r.inputs, r.summary, r.output_path, r.output_name,
         r.output_size, r.expires_at, r.deleted_at, r.created_at, r.created_by, p.full_name as creator_name, r.job_id
    from public.tool_runs r
    left join public.profiles p on p.id = r.created_by`;

function view(row: RunRow, now: number): ToolRunView {
  const expired = row.deleted_at !== null || !row.output_path || Date.parse(iso(row.expires_at)!) <= now;
  return {
    id: row.id,
    tool: row.tool,
    status: row.status,
    error: row.error,
    settings: json(row.settings) ?? {},
    inputs: json(row.inputs) ?? [],
    summary: json(row.summary) ?? {},
    output: row.output_path && row.output_name ? { name: row.output_name, size: Number(row.output_size ?? 0) } : null,
    expired,
    expiresAt: iso(row.expires_at)!,
    createdAt: iso(row.created_at)!,
    createdBy: row.created_by ? { id: row.created_by, name: row.creator_name ?? '' } : null,
    jobId: row.job_id,
  };
}

export interface ToolRunPage {
  items: ToolRunView[];
  total: number;
  page: number;
  pageSize: number;
  /** Who appears in the history (for the "usuário" filter). */
  users: { id: string; name: string }[];
}

/** ?tool&user&from&to&page&pageSize — newest first. */
export async function listToolRuns(db: Db, query: Record<string, unknown>, now = Date.now()): Promise<ToolRunPage> {
  const { page, pageSize, offset } = pagination(query, { defaultSize: 50, maxSize: 200 });
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: (n: string) => string, value: unknown) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };
  const tool = queryText(query, 'tool');
  if (tool) {
    if (!(TOOL_KINDS as string[]).includes(tool)) throw new UserError('ferramenta inválida', 422, 'invalid_field');
    add((n) => `r.tool = ${n}::public.tool_kind`, tool);
  }
  const user = queryText(query, 'user');
  if (user) add((n) => `r.created_by = ${n}`, isUuid(user) ? user : null);
  const from = isoDate(queryText(query, 'from'));
  if (from) add((n) => `r.created_at >= ${n}::date`, from);
  const to = isoDate(queryText(query, 'to'));
  // "até 22/12" includes the whole day
  if (to) add((n) => `r.created_at < ${n}::date + 1`, to);
  const filter = where.length ? ` where ${where.join(' and ')}` : '';

  const [{ total }] = await db.query<{ total: number }>(`select count(*)::int as total from public.tool_runs r${filter}`, params);
  const rows = await db.query<RunRow>(`${SELECT}${filter} order by r.created_at desc limit ${pageSize} offset ${offset}`, params);
  const users = await db.query<{ id: string; name: string }>(
    `select distinct p.id, p.full_name as name from public.tool_runs r join public.profiles p on p.id = r.created_by order by 2`
  );
  return { items: rows.map((r) => view(r, now)), total, page, pageSize, users };
}

async function runRow(db: Db, id: string): Promise<RunRow> {
  if (!isUuid(id)) throw new UserError('execução não encontrada', 404, 'not_found');
  const [row] = await db.query<RunRow>(`${SELECT} where r.id = $1`, [id]);
  if (!row) throw new UserError('execução não encontrada', 404, 'not_found');
  return row;
}

export async function getToolRun(db: Db, id: string, now = Date.now()): Promise<ToolRunView> {
  return view(await runRow(db, id), now);
}

/** Temporary link to the result file, while it hasn't expired. */
export async function toolRunDownload(db: Db, store: FileStore, id: string, now = Date.now()) {
  const row = await runRow(db, id);
  const run = view(row, now);
  if (!row.output_path || !run.output) throw new UserError('esta execução não gerou arquivo', 409, 'no_file');
  if (run.expired) throw new UserError('o arquivo expirou: ele fica disponível por 7 dias', 410, 'expired');
  return {
    url: await store.signedUrl(row.output_path, DOWNLOAD_LINK_SECONDS, run.output.name),
    fileName: run.output.name,
    size: run.output.size,
  };
}

/**
 * Daily routine: removes the result files whose `expires_at` passed and
 * marks `deleted_at` (the row stays). Idempotent — removing a file that is
 * already gone is not an error; a failure is counted, logged and retried
 * the next day.
 */
export async function cleanupToolRuns(db: Db, store: FileStore, now = Date.now()): Promise<{ cleaned: number; errors: number }> {
  const rows = await db.query<{ id: string; output_path: string | null }>(
    `select id, output_path from public.tool_runs
      where deleted_at is null and expires_at < $1
      order by expires_at limit 1000`,
    [new Date(now).toISOString()]
  );
  let errors = 0;
  for (const row of rows) {
    try {
      if (row.output_path) await store.remove([row.output_path]);
      await db.query('update public.tool_runs set deleted_at = $2 where id = $1 and deleted_at is null', [
        row.id,
        new Date(now).toISOString(),
      ]);
    } catch (err) {
      errors += 1;
      console.error(`limpeza do histórico ${row.id} falhou: ${(err as Error).message}`);
    }
  }
  return { cleaned: rows.length - errors, errors };
}
