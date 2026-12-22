// jobs/engine.ts
// The chunked-job lifecycle (docs/arquitetura/design.md §1), the same for
// every kind of job:
//
//   create   → inputs uploaded once to tool-outputs/jobs/{id}/input/…,
//              row in processing_jobs with one entry per part
//   part n   → handler.processPart → tool-outputs/jobs/{id}/part-n
//              (the browser sends them one after the other)
//   assemble → handler.assemble → tool-outputs/jobs/{id}/result/{name};
//              parts and inputs are deleted
//
// A part may fail up to MAX_ATTEMPTS times; after that the job is `failed`
// and "tentar de novo" (retry) resets only the parts that didn't finish.
// Each request is short and the state lives in the database, so closing
// the tab only pauses the job: reopening it resumes from `nextPart`.

import crypto from 'crypto';
import { assertOwnerOrSelf, type AuthUser } from '../auth';
import { UserError } from '../errors';
import type { FileStore } from '../fileStore';
import type { JobPatch, JobRepository } from './repository';
import type { JobKind, JobRecord, JobResult, JobView, PartState } from './types';

export const MAX_ATTEMPTS = 3;
/** A part "running" for longer than this is considered abandoned (crashed request). */
export const STALE_PART_MS = 10 * 60_000;
const DOWNLOAD_LINK_SECONDS = 60 * 60;

export interface OutputFile {
  bytes: Uint8Array;
  contentType: string;
}

export interface PartOutput {
  file: OutputFile | null;
  summary?: unknown;
}

export interface AssembleOutput {
  file: (OutputFile & { fileName: string }) | null;
  summary: Record<string, unknown>;
}

export interface JobFiles {
  /** Reads an input uploaded at creation (`name` as given in `inputFiles`). */
  input(name: string): Promise<Uint8Array>;
  /** Reads the output of a finished part (null if the part produced no file). */
  part(index: number): Promise<Uint8Array | null>;
}

export interface JobHandler<I = unknown> {
  kind: JobKind;
  processPart(job: JobRecord<I>, index: number, files: JobFiles): Promise<PartOutput>;
  assemble(job: JobRecord<I>, files: JobFiles): Promise<AssembleOutput>;
  /** false: a failed job can't be continued with "tentar de novo" (start over instead). Default true. */
  retryable?: boolean;
  /** false: the job routes can't cancel it (e.g. it belongs to a signing batch). Default true. */
  cancelable?: boolean;
  /** true: anyone logged in may follow and continue it (batch work), not only who started it. */
  shared?: boolean;
  /**
   * Called (best effort: errors are only logged) when the job failed for
   * good or was canceled, to undo what the parts did outside the job's own
   * files — cancel the batch, remove the certificates already uploaded…
   */
  onAbort?(job: JobRecord<I>, reason: 'failed' | 'canceled'): Promise<void>;
  /**
   * What the tool history (tool_runs, docs/ferramentas-pdf/design.md §7)
   * keeps of a finished job: the settings to repeat it, metadata of the
   * inputs (never the files) and a short summary. `result` is null when the
   * job failed for good. Kinds without it (signing batch work) aren't in
   * the history.
   */
  history?(job: JobRecord<I>, result: JobResult | null): RunDescription;
}

export type ToolKind = 'generate' | 'split' | 'merge' | 'bulk_download';

export interface RunDescription {
  tool: ToolKind;
  settings: Record<string, unknown>;
  inputs: Record<string, unknown>[];
  summary: Record<string, unknown>;
}

/** Writes the history entry of a job (tools/history.ts). */
export interface RunRecorder {
  record(job: JobRecord, run: RunDescription, outcome: { result: JobResult | null; error: string | null }): Promise<void>;
}

/** What a kind-specific `prepare…` function produces from the request. */
export interface PreparedJob<I = unknown> {
  input: I;
  totalItems: number;
  chunkSize: number;
  partsTotal: number;
  inputFiles?: { name: string; bytes: Uint8Array; contentType: string }[];
  /** Signing batch the job works on (processing_jobs.batch_id). */
  batchId?: string;
}

export interface JobEngineOptions {
  repository: JobRepository;
  store: FileStore;
  handlers: JobHandler<never>[];
  /** Tool history; without it nothing is recorded (tests of the engine alone). */
  recorder?: RunRecorder;
  now?: () => number;
}

const jobPrefix = (id: string) => `jobs/${id}`;
const inputPath = (id: string, name: string) => `${jobPrefix(id)}/input/${name}`;
const partPath = (id: string, index: number) => `${jobPrefix(id)}/part-${index}`;

/** Storage keys can't take every character; the download keeps the real name. */
function storageSafeName(fileName: string): string {
  const ascii = fileName.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return ascii.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'resultado';
}

function errorMessage(err: unknown): string {
  return (err as Error)?.message || String(err);
}

export function createJobEngine(options: JobEngineOptions) {
  const { repository, store } = options;
  const now = options.now ?? Date.now;
  const handlers = new Map<JobKind, JobHandler>();
  for (const handler of options.handlers) handlers.set(handler.kind, handler as unknown as JobHandler);

  const handlerFor = (kind: JobKind): JobHandler => {
    const handler = handlers.get(kind);
    if (!handler) throw new Error(`nenhum processador registrado para trabalhos do tipo ${kind}`);
    return handler;
  };

  const filesOf = (job: JobRecord): JobFiles => ({
    input: (name) => store.get(inputPath(job.id, name)),
    part: async (index) => {
      const path = job.parts[index]?.path;
      return path ? store.get(path) : null;
    },
  });

  async function load(user: AuthUser, id: string): Promise<JobRecord> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new UserError('trabalho não encontrado', 404, 'not_found');
    const job = await repository.get(id);
    if (!job) throw new UserError('trabalho não encontrado', 404, 'not_found');
    if (!handlers.get(job.kind)?.shared) assertOwnerOrSelf(user, job.createdBy);
    return job;
  }

  /** Locks the job and applies `fn`; throws 404 if it vanished. */
  async function update<T>(id: string, fn: (job: JobRecord) => { patch?: JobPatch; value: T }) {
    const updated = await repository.update(id, fn);
    if (!updated) throw new UserError('trabalho não encontrado', 404, 'not_found');
    return updated;
  }

  /** History entry of a finished (or failed) job — best effort: errors are only logged. */
  async function record(job: JobRecord, result: JobResult | null): Promise<void> {
    const handler = handlers.get(job.kind);
    if (!options.recorder || !handler?.history) return;
    try {
      await options.recorder.record(job, handler.history(job, result), { result, error: result ? null : job.error });
    } catch (err) {
      console.error(`histórico do trabalho ${job.id} não foi gravado: ${errorMessage(err)}`);
    }
  }

  async function abort(job: JobRecord, reason: 'failed' | 'canceled'): Promise<void> {
    if (reason === 'failed') await record(job, null);
    const handler = handlers.get(job.kind);
    if (!handler?.onAbort) return;
    try {
      await handler.onAbort(job, reason);
    } catch (err) {
      console.error(`ao desfazer o trabalho ${job.id} (${reason}): ${errorMessage(err)}`);
    }
  }

  async function removeQuietly(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    try {
      await store.remove(paths);
    } catch (err) {
      console.error(`limpeza de arquivos de trabalho falhou: ${errorMessage(err)}`);
    }
  }

  async function removeJobFiles(id: string, keep: string[] = []): Promise<void> {
    try {
      const paths = (await store.list(jobPrefix(id))).filter((p) => !keep.includes(p));
      await removeQuietly(paths);
    } catch (err) {
      console.error(`limpeza do trabalho ${id} falhou: ${errorMessage(err)}`);
    }
  }

  async function view(job: JobRecord): Promise<JobView> {
    const next = job.parts.find((p) => p.status !== 'done');
    let result: JobView['result'] = null;
    if (job.result) {
      const file = job.result.file;
      const expired = Boolean(job.result.expired);
      result = {
        ...job.result.summary,
        expired,
        download:
          file && !expired
            ? {
                url: await store.signedUrl(file.path, DOWNLOAD_LINK_SECONDS, file.fileName),
                fileName: file.fileName,
                size: file.size,
              }
            : null,
      };
    }
    return {
      id: job.id,
      kind: job.kind,
      status: job.status,
      partsTotal: job.partsTotal,
      partsDone: job.partsDone,
      nextPart: next ? next.index : null,
      error: job.error,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
      result,
    };
  }

  const setPart = (job: JobRecord, index: number, change: Partial<PartState>): PartState[] =>
    job.parts.map((p) => (p.index === index ? { ...p, ...change } : p));

  return {
    async create(user: AuthUser, kind: JobKind, prepared: PreparedJob): Promise<JobView> {
      handlerFor(kind);
      const id = crypto.randomUUID();
      const uploaded: string[] = [];
      try {
        for (const file of prepared.inputFiles ?? []) {
          const path = inputPath(id, file.name);
          await store.put(path, file.bytes, file.contentType);
          uploaded.push(path);
        }
        const job = await repository.insert({
          id,
          kind,
          input: prepared.input,
          totalItems: prepared.totalItems,
          chunkSize: prepared.chunkSize,
          partsTotal: prepared.partsTotal,
          createdBy: user.id,
          batchId: prepared.batchId ?? null,
        });
        return view(job);
      } catch (err) {
        await removeQuietly(uploaded);
        throw err;
      }
    },

    async get(user: AuthUser, id: string): Promise<JobView> {
      return view(await load(user, id));
    },

    async runPart(user: AuthUser, id: string, index: number): Promise<JobView> {
      const loaded = await load(user, id);
      if (!Number.isInteger(index) || index < 0 || index >= loaded.partsTotal) {
        throw new UserError(`parte inexistente: ${index + 1} (o trabalho tem ${loaded.partsTotal})`, 404, 'not_found');
      }

      // 1. Claim the part.
      const claim = await update(id, (job) => {
        if (job.status === 'done' || job.parts[index].status === 'done') return { value: 'already_done' as const };
        if (job.status === 'canceled') throw new UserError('o trabalho foi cancelado', 409, 'job_canceled');
        if (job.status === 'failed') {
          throw new UserError('o trabalho falhou — use "tentar de novo" para continuar', 409, 'job_failed');
        }
        if (job.status === 'assembling') throw new UserError('o trabalho já está sendo finalizado', 409, 'job_busy');
        const part = job.parts[index];
        if (part.status === 'running' && part.startedAt && now() - Date.parse(part.startedAt) < STALE_PART_MS) {
          throw new UserError(`a parte ${index + 1} já está sendo processada`, 409, 'part_busy');
        }
        return {
          value: 'claimed' as const,
          patch: {
            status: 'running',
            parts: setPart(job, index, {
              status: 'running',
              attempts: part.attempts + 1,
              startedAt: new Date(now()).toISOString(),
              error: null,
            }),
          },
        };
      });
      if (claim.value === 'already_done') return view(claim.job);

      // 2. Process it (outside any transaction).
      const handler = handlerFor(claim.job.kind);
      let output: PartOutput;
      let path: string | null = null;
      try {
        output = await handler.processPart(claim.job, index, filesOf(claim.job));
        if (output.file) {
          path = partPath(id, index);
          await store.put(path, output.file.bytes, output.file.contentType);
        }
      } catch (err) {
        const message = errorMessage(err);
        const failed = await update(id, (job) => {
          const exhausted = job.parts[index].attempts >= MAX_ATTEMPTS && job.status === 'running';
          return {
            value: exhausted,
            patch: {
              parts: setPart(job, index, { status: 'failed', error: message, startedAt: null }),
              ...(exhausted ? { status: 'failed', error: `parte ${index + 1} de ${job.partsTotal}: ${message}` } : {}),
            },
          };
        });
        if (failed.value) await abort(failed.job, 'failed');
        throw err instanceof UserError ? err : new UserError(`parte ${index + 1}: ${message}`, 500, 'part_failed');
      }

      // 3. Record it.
      const saved = await update(id, (job) => {
        if (job.status === 'canceled') return { value: 'canceled' as const };
        return {
          value: 'ok' as const,
          patch: {
            parts: setPart(job, index, {
              status: 'done',
              path,
              error: null,
              startedAt: null,
              summary: output.summary ?? null,
            }),
          },
        };
      });
      if (saved.value === 'canceled' && path) await removeQuietly([path]);
      return view(saved.job);
    },

    async assemble(user: AuthUser, id: string): Promise<JobView> {
      await load(user, id);
      const claim = await update(id, (job) => {
        if (job.status === 'done') return { value: 'already_done' as const };
        if (job.status === 'canceled') throw new UserError('o trabalho foi cancelado', 409, 'job_canceled');
        if (job.status === 'failed') {
          throw new UserError('o trabalho falhou — use "tentar de novo" para continuar', 409, 'job_failed');
        }
        const missing = job.parts.filter((p) => p.status !== 'done').length;
        if (missing > 0) {
          throw new UserError(`ainda faltam ${missing} parte(s) para juntar o resultado`, 409, 'parts_missing');
        }
        return { value: 'claimed' as const, patch: { status: 'assembling' } };
      });
      if (claim.value === 'already_done') return view(claim.job);

      const handler = handlerFor(claim.job.kind);
      let result: JobResult;
      try {
        const output = await handler.assemble(claim.job, filesOf(claim.job));
        let file: JobResult['file'] = null;
        if (output.file) {
          const path = `${jobPrefix(id)}/result/${storageSafeName(output.file.fileName)}`;
          await store.put(path, output.file.bytes, output.file.contentType);
          file = {
            path,
            fileName: output.file.fileName,
            size: output.file.bytes.length,
            contentType: output.file.contentType,
          };
        }
        result = { summary: output.summary, file };
      } catch (err) {
        const message = errorMessage(err);
        const failed = await update(id, () => ({
          value: null,
          patch: { status: 'failed', error: `ao juntar o resultado: ${message}` },
        }));
        await abort(failed.job, 'failed');
        throw err instanceof UserError ? err : new UserError(`ao juntar o resultado: ${message}`, 500, 'assemble_failed');
      }

      const done = await update(id, (job) => ({
        value: null,
        patch: {
          status: 'done',
          result,
          error: null,
          finishedAt: new Date(now()).toISOString(),
          parts: job.parts.map((p) => ({ ...p, path: null })),
        },
      }));
      // Parts and inputs are no longer needed.
      await removeJobFiles(id, result.file ? [result.file.path] : []);
      await record(done.job, result);
      return view(done.job);
    },

    async retry(user: AuthUser, id: string): Promise<JobView> {
      const loaded = await load(user, id);
      if (handlerFor(loaded.kind).retryable === false) {
        throw new UserError('este trabalho não pode ser retomado: comece de novo', 409, 'job_not_retryable');
      }
      const { job } = await update(id, (current) => {
        if (current.status !== 'failed') {
          throw new UserError('só um trabalho que falhou pode ser retomado', 409, 'job_not_failed');
        }
        return {
          value: null,
          patch: {
            status: 'running',
            error: null,
            parts: current.parts.map((p) =>
              p.status === 'done' ? p : { ...p, status: 'pending', attempts: 0, error: null, startedAt: null }
            ),
          },
        };
      });
      return view(job);
    },

    async cancel(user: AuthUser, id: string): Promise<JobView> {
      const loaded = await load(user, id);
      if (handlerFor(loaded.kind).cancelable === false) {
        throw new UserError('este trabalho não pode ser cancelado por aqui', 409, 'job_not_cancelable');
      }
      const { job, value } = await update(id, (current) => {
        if (current.status === 'done' || current.status === 'canceled') return { value: false };
        return {
          value: true,
          patch: { status: 'canceled', finishedAt: new Date(now()).toISOString() },
        };
      });
      if (value) {
        await removeJobFiles(id);
        await abort(job, 'canceled');
      }
      return view(job);
    },

    /**
     * Stops the unfinished jobs of a signing batch (the batch was canceled
     * or signed by another job): no permission check, no `onAbort` — the
     * caller already decided what happens to the batch.
     */
    async stopBatchJobs(batchId: string, reason: string): Promise<void> {
      for (const id of await repository.activeForBatch(batchId)) {
        const { value } = await update(id, (current) =>
          ['done', 'canceled'].includes(current.status)
            ? { value: false }
            : { value: true, patch: { status: 'canceled', error: reason, finishedAt: new Date(now()).toISOString() } }
        );
        if (value) await removeJobFiles(id);
      }
    },

    /** The latest job of a kind for a batch (any status), as the API shows it. */
    async latestForBatch(batchId: string, kind: JobKind): Promise<JobView | null> {
      const job = await repository.latestForBatch(batchId, kind);
      return job ? view(job) : null;
    },

    /**
     * Daily routine: jobs older than `retentionDays` lose their files;
     * unfinished ones become `canceled` (abandoned). Idempotent.
     */
    async cleanup(retentionDays: number): Promise<{ cleaned: number; errors: number }> {
      const before = new Date(now() - retentionDays * 86_400_000);
      const jobs = await repository.listForCleanup(before);
      let errors = 0;
      for (const old of jobs) {
        try {
          await store.remove(await store.list(jobPrefix(old.id)));
          await update(old.id, (job) =>
            job.status === 'done'
              ? { value: null, patch: { result: job.result ? { ...job.result, expired: true } : null } }
              : job.status === 'canceled'
                ? { value: null }
                : {
                    value: null,
                    patch: {
                      status: 'canceled',
                      error: job.error ?? `abandonado: não concluído em ${retentionDays} dias`,
                      finishedAt: new Date(now()).toISOString(),
                    },
                  }
          );
        } catch (err) {
          errors += 1;
          console.error(`limpeza do trabalho ${old.id} falhou: ${errorMessage(err)}`);
        }
      }
      return { cleaned: jobs.length - errors, errors };
    },
  };
}

export type JobEngine = ReturnType<typeof createJobEngine>;
