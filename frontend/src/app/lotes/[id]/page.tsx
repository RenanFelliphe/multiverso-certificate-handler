"use client";

// A signing batch: follows the generation of the single PDF (chunked job,
// resumed automatically when the page opens), offers the download for the
// Certisign, receives the signed PDF back (checked, then split in parts)
// and lists the certificates in PDF order. Owner: cancel the batch.

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { Alert, Button, Card, FileDrop, LoadingBlock, Modal, Pill, Stat, fieldClass } from "@/components/ui";
import { ApiError, formatBytes, type JobView } from "@/lib/api";
import { RequireAuth, useMe } from "@/lib/auth";
import {
  batchLabel,
  batchTone,
  cancelBatch,
  formatDateTime,
  getBatch,
  mergedDownload,
  sendSignedPdf,
  signedDownload,
  startBatchPdf,
  type BatchDetail,
  type SignedProblem,
} from "@/lib/batches";
import { CERTIFICATE_STATUS } from "@/lib/catalog";
import { driveJob, JobStopped } from "@/lib/jobs";

export default function BatchPage() {
  return (
    <RequireAuth>
      <AppShell>
        <BatchView />
      </AppShell>
    </RequireAuth>
  );
}

const ACTIVE = ["pending", "running", "assembling"];
const isActive = (job: JobView | null | undefined): job is JobView => Boolean(job && ACTIVE.includes(job.status));

function Progress({ job, label }: { job: JobView | null; label: string }) {
  const total = job?.partsTotal ?? 0;
  const done = job?.partsDone ?? 0;
  const step = !job
    ? "Enviando e conferindo…"
    : job.status === "assembling" || (job.nextPart === null && total > 0)
      ? "Finalizando…"
      : `Parte ${Math.min(done + 1, total)} de ${total}`;
  const percent = !job ? 3 : total === 0 ? 100 : Math.max(3, Math.round((done / (total + 1)) * 100));
  return (
    <div className="space-y-2" role="status" aria-live="polite">
      <div className="flex items-center justify-between text-xs font-medium text-ink-600">
        <span>
          {label} — {step}
        </span>
        {job && total > 1 && <span className="tabular-nums">{Math.round((done / total) * 100)}%</span>}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-ink-100">
        <div className="h-full rounded-full bg-brand-500 transition-all duration-500" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs text-ink-400">Pode sair desta tela: ao voltar ao lote, o trabalho continua de onde parou.</p>
    </div>
  );
}

function BatchView() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const [batch, setBatch] = useState<BatchDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState<{ kind: "generation" | "signed"; job: JobView | null } | null>(null);
  const [signedProblems, setSignedProblems] = useState<SignedProblem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [canceling, setCanceling] = useState(false);
  const stopped = useRef(false);
  const driving = useRef(false);

  const load = useCallback(
    () =>
      getBatch(id).then(
        (b) => {
          setBatch(b);
          return b;
        },
        (err: Error) => {
          setError(err.message);
          return null;
        }
      ),
    [id]
  );

  const drive = useCallback(
    async (kind: "generation" | "signed", start: () => Promise<JobView>) => {
      if (driving.current) return;
      driving.current = true;
      stopped.current = false;
      setRunning({ kind, job: null });
      setError(null);
      try {
        await driveJob(await start(), (job) => setRunning({ kind, job }), () => stopped.current);
        setNotice(kind === "generation" ? "PDF do lote pronto." : "PDF assinado conferido: os certificados foram guardados.");
      } catch (err) {
        if (!(err instanceof JobStopped)) {
          setError((err as Error).message);
          if (err instanceof ApiError && Array.isArray(err.details.problems)) setSignedProblems(err.details.problems as SignedProblem[]);
        }
      } finally {
        driving.current = false;
        setRunning(null);
        await load();
      }
    },
    [load]
  );

  // Open the page → resume a job left half-way.
  useEffect(() => {
    let alive = true;
    void load().then((b) => {
      if (!alive || !b) return;
      if (isActive(b.jobs.generation)) void drive("generation", async () => b.jobs.generation!);
      else if (isActive(b.jobs.signedReturn)) void drive("signed", async () => b.jobs.signedReturn!);
    });
    return () => {
      alive = false;
      stopped.current = true;
    };
  }, [load, drive]);

  const download = async (fetchLink: () => Promise<{ url: string }>) => {
    try {
      window.location.href = (await fetchLink()).url;
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const sendSigned = (file: File) => {
    setSignedProblems([]);
    setNotice(null);
    void drive("signed", () => sendSignedPdf(id, file));
  };

  if (!batch) {
    return (
      <>
        <PageHeader crumbs={[{ href: "/lotes", label: "Lotes de assinatura" }]} title="Lote" />
        <PageBody>{error ? <Alert kind="error">{error}</Alert> : <LoadingBlock />}</PageBody>
      </>
    );
  }

  const open = batch.status === "awaiting_signature";
  const generationFailed = batch.jobs.generation?.status === "failed";

  return (
    <>
      <PageHeader
        crumbs={[{ href: "/lotes", label: "Lotes de assinatura" }]}
        title={
          <span className="flex flex-wrap items-center gap-3">
            Lote #{batch.number} <Pill tone={batchTone(batch)}>{batchLabel(batch)}</Pill>
          </span>
        }
        description={
          <>
            Criado em {formatDateTime(batch.createdAt)}
            {batch.createdBy ? ` por ${batch.createdBy}` : ""}
            {batch.signedAt && ` · assinado em ${formatDateTime(batch.signedAt)}`}
            {batch.canceledAt && ` · cancelado em ${formatDateTime(batch.canceledAt)}${batch.canceledBy ? ` por ${batch.canceledBy}` : ""}`}
          </>
        }
        actions={
          open && me.role === "owner" && !running ? (
            <Button variant="secondary" onClick={() => setCanceling(true)}>
              Cancelar lote
            </Button>
          ) : undefined
        }
      />
      <PageBody>
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Certificados" value={batch.certificateCount} />
          <Stat label="Páginas de certificados" value={batch.pageCount} />
          <Stat label="Cursos" value={batch.courses.length || "—"} />
        </div>

        {notice && <Alert kind="success">{notice}</Alert>}
        {error && (
          <Alert kind="error">
            <p>{error}</p>
            {signedProblems.length > 1 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-5">
                {signedProblems.map((p, i) => (
                  <li key={i}>{p.message}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}

        {batch.status === "canceled" && (
          <Alert kind="info">
            Lote cancelado{batch.cancelReason ? `: ${batch.cancelReason}` : ""}. Os {batch.certificateCount} certificados voltaram a
            pendentes (com o mesmo número de registro) e podem entrar num novo lote.
          </Alert>
        )}

        {open && (
          <Card>
            <h2 className="mb-1 text-lg font-bold text-ink-900">1. PDF para assinar</h2>
            <p className="mb-4 text-sm text-ink-500">
              Um PDF único com as {batch.pageCount} páginas, na ordem da tabela abaixo. Envie-o ao Certisign sem tirar nem
              reordenar páginas.
            </p>
            {running?.kind === "generation" ? (
              <Progress job={running.job} label="Gerando o PDF" />
            ) : batch.pdfReady ? (
              <Button onClick={() => void download(() => mergedDownload(batch.id))}>
                Baixar lote-{batch.number}.pdf{batch.mergedSize ? ` (${formatBytes(batch.mergedSize)})` : ""}
              </Button>
            ) : (
              <div className="space-y-3">
                {generationFailed && <Alert kind="warning">A geração do PDF falhou: {batch.jobs.generation?.error}</Alert>}
                <Button onClick={() => void drive("generation", () => startBatchPdf(batch.id))}>Gerar o PDF</Button>
              </div>
            )}
          </Card>
        )}

        {open && batch.pdfReady && (
          <Card>
            <h2 className="mb-1 text-lg font-bold text-ink-900">2. Retorno assinado</h2>
            <p className="mb-4 text-sm text-ink-500">
              Envie o PDF devolvido pelo Certisign. O sistema confere o nome em cada página e as páginas finais (protocolo e QR
              Code); se algo não bater, nada é gravado. Cada aluno recebe o seu certificado com as páginas do Certisign.
            </p>
            {running?.kind === "signed" ? (
              <Progress job={running.job} label="Separando o PDF assinado" />
            ) : (
              <FileDrop
                accept=".pdf"
                label="Arraste o PDF assinado ou clique para escolher"
                hint="O mesmo arquivo baixado do portal de assinatura (pode estar protegido)."
                onFiles={([file]) => sendSigned(file)}
                disabled={Boolean(running)}
              />
            )}
          </Card>
        )}

        {batch.certificates.length > 0 && (
          <Card className="overflow-x-auto !p-0">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-ink-200 bg-ink-50/70 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">
                <tr>
                  <th className="px-5 py-3 text-right">Pág.</th>
                  <th className="px-3 py-3">Aluno</th>
                  <th className="px-3 py-3">Curso · Edição</th>
                  <th className="px-3 py-3">Registro</th>
                  <th className="px-3 py-3">Código</th>
                  <th className="px-5 py-3">Situação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {batch.certificates.map((c) => (
                  <tr key={c.id}>
                    <td className="px-5 py-2.5 text-right text-ink-500 tabular-nums">
                      {c.pageCount > 1 ? `${c.batchPage}–${c.batchPage + c.pageCount - 1}` : c.batchPage}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-ink-900">{c.studentName}</td>
                    <td className="px-3 py-2.5 text-ink-600">
                      {c.courseName} · {c.editionName}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">{c.registrationLabel ?? "—"}</td>
                    <td className="px-3 py-2.5 font-mono text-xs">{c.verificationCode}</td>
                    <td className="px-5 py-2.5">
                      {c.signed ? (
                        <button
                          type="button"
                          className="text-sm font-semibold text-leaf-700 hover:underline"
                          onClick={() => void download(() => signedDownload(batch.id, c.id))}
                        >
                          Baixar assinado
                        </button>
                      ) : (
                        <span className="text-ink-500">{CERTIFICATE_STATUS[c.status as keyof typeof CERTIFICATE_STATUS] ?? c.status}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </PageBody>

      {canceling && (
        <CancelDialog
          number={batch.number}
          onClose={() => setCanceling(false)}
          onConfirm={async (reason) => {
            stopped.current = true;
            const updated = await cancelBatch(batch.id, reason);
            setBatch({ ...updated });
            setCanceling(false);
            setNotice(null);
          }}
        />
      )}
    </>
  );
}

function CancelDialog({
  number,
  onClose,
  onConfirm,
}: {
  number: number;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const expected = `lote ${number}`;
  return (
    <Modal title={`Cancelar o lote #${number}`} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-ink-600">
          Os certificados voltam a pendentes e mantêm o número de registro. Se o PDF já foi enviado ao Certisign, não use a
          versão assinada dele: o retorno de um lote cancelado é recusado.
        </p>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink-700">Motivo</span>
          <textarea className={`${fieldClass} w-full`} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink-700">
            Para confirmar, digite <span className="font-mono">{expected}</span>
          </span>
          <input className={`${fieldClass} w-full`} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={onClose}>
            Voltar
          </Button>
          <Button
            loading={busy}
            disabled={typed.trim().toLowerCase() !== expected}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm(reason);
              } catch (err) {
                setError((err as Error).message);
                setBusy(false);
              }
            }}
          >
            Cancelar lote
          </Button>
        </div>
      </div>
    </Modal>
  );
}
