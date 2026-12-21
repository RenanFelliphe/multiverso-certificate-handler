"use client";

import type { Download } from "@/lib/api";
import type { JobRunner } from "@/lib/jobs";
import { Alert, Button, DownloadButton } from "./ui";

/**
 * Progress of a chunked job ("parte X de Y"), the "tentar de novo" buttons
 * (with the error) after a failure, and the offer to continue a job interrupted in an
 * earlier visit. `onDone` receives the job finished by retry/resume.
 */
export function JobStatus<R>({ runner, onDone }: { runner: JobRunner; onDone: (result: R) => void }) {
  const { job, busy, failed, error, interrupted, resumed } = runner;

  const finish = async (action: () => Promise<{ result: unknown }>) => {
    try {
      const done = await action();
      onDone(done.result as R);
    } catch {
      // the runner keeps the failed state; the buttons stay on screen
    }
  };

  if (busy && !failed) {
    const total = job?.partsTotal ?? 0;
    const done = job?.partsDone ?? 0;
    const label = !job
      ? "Enviando e preparando…"
      : job.status === "assembling" || (job.nextPart === null && total > 0)
        ? "Juntando o resultado…"
        : `Parte ${Math.min(done + 1, total)} de ${total}`;
    const percent = !job ? 3 : total === 0 ? 100 : Math.max(3, Math.round((done / (total + 1)) * 100));
    return (
      <div className="space-y-2" role="status" aria-live="polite">
        <div className="flex items-center justify-between text-xs font-medium text-ink-600">
          <span>{label}</span>
          {job && total > 1 && <span className="tabular-nums">{Math.round((done / total) * 100)}%</span>}
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-ink-100">
          <div className="h-full rounded-full bg-brand-500 transition-all duration-500" style={{ width: `${percent}%` }} />
        </div>
        <p className="text-xs text-ink-400">
          Pode sair desta tela: ao voltar, o trabalho continua de onde parou.{" "}
          <button type="button" className="font-semibold text-ink-500 underline" onClick={() => void runner.discard()}>
            Cancelar
          </button>
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-3">
        <Alert kind="error">{error}</Alert>
        {failed && job && (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={() => void finish(runner.retry)}>
              Tentar de novo ({job.partsDone} de {job.partsTotal} partes prontas)
            </Button>
            <Button variant="ghost" onClick={() => void runner.discard()}>
              Descartar
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (interrupted) {
    return (
      <Alert kind="info">
        <p className="mb-3">
          Um trabalho desta ferramenta ficou pela metade ({interrupted.partsDone} de {interrupted.partsTotal} partes
          {interrupted.status === "failed" ? ", com falha" : ""}). Os arquivos enviados continuam no servidor.
        </p>
        <div className="flex flex-wrap gap-3">
          {/* The result shows below (`resumed`): the screen's own state is from another visit. */}
          <Button onClick={() => void runner.resume().catch(() => {})}>Continuar</Button>
          <Button variant="secondary" onClick={() => void runner.discard()}>
            Descartar
          </Button>
        </div>
      </Alert>
    );
  }

  const download = (resumed?.result as { download?: Download | null } | null)?.download;
  if (resumed && download) {
    return (
      <Alert kind="success">
        <p className="mb-3 font-medium">O trabalho que estava em andamento terminou.</p>
        <DownloadButton download={download} />
      </Alert>
    );
  }

  return null;
}
