// jobs/types.ts
// Chunked processing (docs/arquitetura/design.md §1): a big job is split
// into parts; each part is one request; a last request assembles them.

export type JobKind =
  | 'batch_generate'
  | 'signed_return'
  | 'tool_generate'
  | 'tool_split'
  | 'tool_merge'
  | 'bulk_download';

export type JobStatus = 'pending' | 'running' | 'assembling' | 'done' | 'failed' | 'canceled';

export type PartStatus = 'pending' | 'running' | 'done' | 'failed';

export interface PartState {
  index: number;
  status: PartStatus;
  attempts: number;
  /** Output of the part in the bucket, or null (part produced no file). */
  path: string | null;
  error: string | null;
  /** ISO time the current attempt started. */
  startedAt: string | null;
  /** Whatever the handler reports for this part (successes, failures…). */
  summary: unknown;
}

export interface StoredFile {
  path: string;
  fileName: string;
  size: number;
  contentType: string;
}

export interface JobResult {
  summary: Record<string, unknown>;
  file: StoredFile | null;
  /** The final file was removed by the cleanup routine. */
  expired?: boolean;
}

export interface JobRecord<I = unknown> {
  id: string;
  kind: JobKind;
  status: JobStatus;
  input: I;
  totalItems: number;
  chunkSize: number;
  partsTotal: number;
  partsDone: number;
  parts: PartState[];
  result: JobResult | null;
  error: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

/** What the API answers about a job (GET /api/jobs/:id and the other job routes). */
export interface JobView {
  id: string;
  kind: JobKind;
  status: JobStatus;
  partsTotal: number;
  partsDone: number;
  /** Index of the first part not done yet (what the browser sends next), or null. */
  nextPart: number | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  result:
    | (Record<string, unknown> & {
        download: { url: string; fileName: string; size: number } | null;
        expired: boolean;
      })
    | null;
}
