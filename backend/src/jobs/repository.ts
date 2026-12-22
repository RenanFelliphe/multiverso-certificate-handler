// jobs/repository.ts
// public.processing_jobs. Every state change goes through `update`, which
// locks the row (select … for update) for the duration of a short
// transaction — two tabs sending the same part can't both win.

import type { Db } from '../db';
import type { JobKind, JobRecord, JobResult, JobStatus, PartState } from './types';

interface JobRow {
  id: string;
  kind: JobKind;
  status: JobStatus;
  input: unknown;
  total_items: number;
  chunk_size: number;
  parts_total: number;
  parts_done: number;
  parts: PartState[];
  result: JobResult | null;
  error: string | null;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  finished_at: Date | string | null;
}

const iso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/** jsonb may come back as text depending on the driver. */
const json = <T>(value: unknown): T => (typeof value === 'string' ? (JSON.parse(value) as T) : (value as T));

function fromRow<I>(row: JobRow): JobRecord<I> {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    input: json<I>(row.input),
    totalItems: row.total_items,
    chunkSize: row.chunk_size,
    partsTotal: row.parts_total,
    partsDone: row.parts_done,
    parts: json<PartState[]>(row.parts),
    result: json<JobResult | null>(row.result),
    error: row.error,
    createdBy: row.created_by,
    createdAt: iso(row.created_at)!,
    updatedAt: iso(row.updated_at)!,
    finishedAt: iso(row.finished_at),
  };
}

export interface NewJob {
  id: string;
  kind: JobKind;
  input: unknown;
  totalItems: number;
  chunkSize: number;
  partsTotal: number;
  createdBy: string;
  batchId?: string | null;
}

/** Fields `update` may change. */
export type JobPatch = Partial<Pick<JobRecord, 'status' | 'parts' | 'result' | 'error' | 'finishedAt'>>;

export interface JobRepository {
  insert(job: NewJob): Promise<JobRecord>;
  get<I = unknown>(id: string): Promise<JobRecord<I> | null>;
  /**
   * Locks the job, calls `fn` with its current state and saves the patch it
   * returns (if any). Returns null when the job doesn't exist.
   */
  update<T>(id: string, fn: (job: JobRecord) => { patch?: JobPatch; value: T }): Promise<{ job: JobRecord; value: T } | null>;
  /** Jobs created before `before` whose files may still be in the bucket. */
  listForCleanup(before: Date): Promise<JobRecord[]>;
  /** Ids of the unfinished jobs of a signing batch. */
  activeForBatch(batchId: string): Promise<string[]>;
  /** The most recent job of a kind for a signing batch. */
  latestForBatch(batchId: string, kind: JobKind): Promise<JobRecord | null>;
}

const COLUMNS = `id, kind, status, input, total_items, chunk_size, parts_total, parts_done, parts,
  result, error, created_by, created_at, updated_at, finished_at`;

export function emptyParts(total: number): PartState[] {
  return Array.from({ length: total }, (_, index) => ({
    index,
    status: 'pending' as const,
    attempts: 0,
    path: null,
    error: null,
    startedAt: null,
    summary: null,
  }));
}

export function dbJobRepository(db: Db): JobRepository {
  return {
    async insert(job) {
      const rows = await db.query<JobRow>(
        `insert into public.processing_jobs
           (id, kind, input, total_items, chunk_size, parts_total, parts, created_by, batch_id)
         values ($1, $2, $3::jsonb, $4, $5, $6, $7::jsonb, $8, $9)
         returning ${COLUMNS}`,
        [
          job.id,
          job.kind,
          JSON.stringify(job.input),
          job.totalItems,
          job.chunkSize,
          job.partsTotal,
          JSON.stringify(emptyParts(job.partsTotal)),
          job.createdBy,
          job.batchId ?? null,
        ]
      );
      return fromRow(rows[0]);
    },

    async activeForBatch(batchId) {
      const rows = await db.query<{ id: string }>(
        `select id from public.processing_jobs
          where batch_id = $1 and status in ('pending', 'running', 'assembling', 'failed')`,
        [batchId]
      );
      return rows.map((r) => r.id);
    },

    async latestForBatch(batchId, kind) {
      const rows = await db.query<JobRow>(
        `select ${COLUMNS} from public.processing_jobs
          where batch_id = $1 and kind = $2 order by created_at desc limit 1`,
        [batchId, kind]
      );
      return rows[0] ? fromRow(rows[0]) : null;
    },

    async get<I>(id: string) {
      const rows = await db.query<JobRow>(`select ${COLUMNS} from public.processing_jobs where id = $1`, [id]);
      return rows[0] ? fromRow<I>(rows[0]) : null;
    },

    async update(id, fn) {
      return db.tx(async (tx) => {
        const rows = await tx.query<JobRow>(
          `select ${COLUMNS} from public.processing_jobs where id = $1 for update`,
          [id]
        );
        if (!rows[0]) return null;
        const current = fromRow(rows[0]);
        const { patch, value } = fn(current);
        if (!patch || Object.keys(patch).length === 0) return { job: current, value };

        const next: JobRecord = { ...current, ...patch };
        const partsDone = next.parts.filter((p) => p.status === 'done').length;
        const saved = await tx.query<JobRow>(
          `update public.processing_jobs
              set status = $2, parts = $3::jsonb, parts_done = $4, result = $5::jsonb,
                  error = $6, finished_at = $7
            where id = $1
          returning ${COLUMNS}`,
          [
            id,
            next.status,
            JSON.stringify(next.parts),
            partsDone,
            next.result === null ? null : JSON.stringify(next.result),
            next.error,
            next.finishedAt,
          ]
        );
        return { job: fromRow(saved[0]), value };
      });
    },

    async listForCleanup(before) {
      const rows = await db.query<JobRow>(
        `select ${COLUMNS} from public.processing_jobs
          where created_at < $1
            and (status in ('pending', 'running', 'assembling', 'failed')
                 or (status = 'done' and coalesce((result ->> 'expired')::boolean, false) = false))
          order by created_at
          limit 500`,
        [before.toISOString()]
      );
      return rows.map((row) => fromRow(row));
    },
  };
}
