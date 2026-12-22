"use client";

// Drives a chunked job from the browser (docs/arquitetura/design.md §1):
// sends the parts one after the other, then asks the API to assemble.
// The job id is kept in localStorage per tool, so closing the tab only
// pauses it — reopening the tool offers to continue where it stopped.

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, assembleJob, cancelJob, getJob, retryJob, runJobPart, type JobView } from "./api";

export type ToolKey = "generate" | "generate-db" | "split" | "merge" | "bulk";

const storageKey = (tool: ToolKey) => `job:${tool}`;
const remember = (tool: ToolKey, id: string) => localStorage.setItem(storageKey(tool), id);
const forget = (tool: ToolKey) => localStorage.removeItem(storageKey(tool));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Consecutive errors (network, API down) tolerated before giving up. */
const MAX_CONSECUTIVE_ERRORS = 5;

export class JobStopped extends Error {}

/** Runs the job to the end. Throws when it fails, is canceled or `stop()` returns true. */
export async function driveJob(
  first: JobView,
  onProgress: (job: JobView) => void,
  stop: () => boolean
): Promise<JobView> {
  let job = first;
  let errors = 0;
  for (;;) {
    onProgress(job);
    if (job.status === "done") return job;
    if (job.status === "failed") throw new ApiError(job.error ?? "O trabalho falhou.", 500, "job_failed");
    if (job.status === "canceled") throw new JobStopped("Trabalho cancelado.");
    if (stop()) throw new JobStopped("Trabalho pausado.");
    try {
      job = job.nextPart !== null ? await runJobPart(job.id, job.nextPart) : await assembleJob(job.id);
      errors = 0;
    } catch (err) {
      errors += 1;
      // The API counts the attempts of each part (3, then the job fails):
      // read the job again and decide from its state.
      try {
        job = await getJob(job.id);
      } catch (readErr) {
        if (errors >= MAX_CONSECUTIVE_ERRORS) throw readErr;
      }
      if (job.status === "running" || job.status === "pending" || job.status === "assembling") {
        if (errors >= MAX_CONSECUTIVE_ERRORS) throw err;
        const busy = err instanceof ApiError && (err.code === "part_busy" || err.code === "job_busy");
        await sleep(busy ? 5000 : 1000 * errors);
      }
    }
  }
}

export interface JobRunner {
  /** Creating or running a job. */
  busy: boolean;
  /** Last known state of the running/failed job. */
  job: JobView | null;
  /** The job failed: `retry()` continues from the parts that are missing. */
  failed: boolean;
  /** Message of the last failure (creation, a part, assembling), or null. */
  error: string | null;
  /** A job of this tool was interrupted (tab closed) and can be resumed. */
  interrupted: JobView | null;
  /** Result of a job finished via resume (the screen's own state is gone). */
  resumed: JobView | null;
  run(start: () => Promise<JobView>): Promise<JobView>;
  retry(): Promise<JobView>;
  resume(): Promise<JobView>;
  /** Cancels the current, failed or interrupted job. */
  discard(): Promise<void>;
}

export function useJobRunner(tool: ToolKey): JobRunner {
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<JobView | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [interrupted, setInterrupted] = useState<JobView | null>(null);
  const [resumed, setResumed] = useState<JobView | null>(null);
  const stopped = useRef(false);

  // A job left half-way in an earlier visit?
  useEffect(() => {
    const id = localStorage.getItem(storageKey(tool));
    if (!id) return;
    let alive = true;
    getJob(id)
      .then((found) => {
        if (!alive) return;
        if (found.status === "done" || found.status === "canceled") {
          forget(tool);
          if (found.status === "done" && (found.result as { download?: unknown } | null)?.download) setResumed(found);
        } else {
          setInterrupted(found);
        }
      })
      .catch(() => forget(tool));
    return () => {
      alive = false;
      stopped.current = true;
    };
  }, [tool]);

  const drive = useCallback(
    async (first: JobView): Promise<JobView> => {
      remember(tool, first.id);
      stopped.current = false;
      setFailed(false);
      setError(null);
      try {
        const done = await driveJob(first, setJob, () => stopped.current);
        forget(tool);
        setJob(null);
        return done;
      } catch (err) {
        if (err instanceof JobStopped) setJob(null);
        else setFailed(true);
        throw err;
      }
    },
    [tool]
  );

  const withBusy = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    setBusy(true);
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof JobStopped)) setError((err as Error)?.message || "Erro inesperado.");
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    busy,
    job,
    failed,
    error,
    interrupted,
    resumed,
    run: (start) =>
      withBusy(async () => {
        setJob(null);
        setResumed(null);
        setInterrupted(null);
        setFailed(false);
        setError(null);
        return drive(await start());
      }),
    retry: () =>
      withBusy(async () => {
        if (!job) throw new Error("Nenhum trabalho para retomar.");
        return drive(job.status === "failed" ? await retryJob(job.id) : await getJob(job.id));
      }),
    resume: () =>
      withBusy(async () => {
        if (!interrupted) throw new Error("Nenhum trabalho interrompido.");
        const current = interrupted.status === "failed" ? await retryJob(interrupted.id) : interrupted;
        setInterrupted(null);
        const done = await drive(current);
        setResumed(done);
        return done;
      }),
    discard: async () => {
      const target = job ?? interrupted;
      stopped.current = true;
      forget(tool);
      setJob(null);
      setInterrupted(null);
      setFailed(false);
      setError(null);
      if (target) await cancelJob(target.id).catch(() => {});
    },
  };
}
