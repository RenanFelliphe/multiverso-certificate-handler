"use client";

// One certificate (docs/navegacao.md §3): data, what was printed (frozen
// by the batch), history, and the actions — correct (pending), second
// copy, cancel, download.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { CertificateActions } from "@/components/CertificateActions";
import { Timeline } from "@/components/Timeline";
import { Alert, Button, Card, FormField, LoadingBlock, Pill, fieldClass } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/batches";
import { CERTIFICATE_STATUS, formatDate, formatHours } from "@/lib/catalog";
import { getCertificate, statusTone, updateCertificate, type CertificateDetail } from "@/lib/certificates";

export default function CertificatePage() {
  return (
    <RequireAuth>
      <AppShell>
        <CertificateView />
      </AppShell>
    </RequireAuth>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold tracking-wider text-ink-400 uppercase">{label}</dt>
      <dd className="text-ink-800">{children}</dd>
    </div>
  );
}

function CertificateView() {
  const { id } = useParams<{ id: string }>();
  const [cert, setCert] = useState<CertificateDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => {
    getCertificate(id).then(
      (c) => (setCert(c), setError(null)),
      (err: Error) => setError(err.message)
    );
  }, [id]);
  useEffect(load, [load]);

  const crumbs = [{ href: "/certificados", label: "Certificados" }];
  if (!cert) {
    return (
      <>
        <PageHeader crumbs={crumbs} title="Certificado" />
        <PageBody>{error ? <Alert kind="error">{error}</Alert> : <LoadingBlock />}</PageBody>
      </>
    );
  }

  const source = Object.entries(cert.sourceData).filter(([, v]) => v !== null && v !== "");

  return (
    <>
      <PageHeader
        crumbs={crumbs}
        title={
          <>
            <span className="font-mono">{cert.verificationCode}</span> <Pill tone={statusTone(cert.status)}>{CERTIFICATE_STATUS[cert.status]}</Pill>
          </>
        }
        description={
          <p>
            <Link href={`/alunos/${cert.studentId}`} className="font-semibold text-brand-700 hover:underline">
              {cert.studentName}
            </Link>{" "}
            ·{" "}
            <Link href={`/cursos/${cert.courseId}`} className="hover:underline">
              {cert.courseName}
            </Link>{" "}
            · {cert.editionName}
          </p>
        }
        actions={
          <>
            {cert.status === "pending" && !editing && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Corrigir
              </Button>
            )}
            <CertificateActions certificate={cert} onChanged={load} />
          </>
        }
      />
      <PageBody>
        {error && <Alert kind="error">{error}</Alert>}
        {cert.replacesId && (
          <Alert kind="info">
            Segunda via do certificado{" "}
            <Link href={`/certificados/${cert.replacesId}`} className="font-semibold underline">
              anterior
            </Link>
            .
          </Alert>
        )}
        {cert.replacedById && (
          <Alert kind="warning">
            Substituído pela{" "}
            <Link href={`/certificados/${cert.replacedById}`} className="font-semibold underline">
              segunda via
            </Link>
            .
          </Alert>
        )}
        {cert.cancel && (
          <Alert kind="warning">
            Cancelado em {formatDateTime(cert.cancel.at)}
            {cert.cancel.by && ` por ${cert.cancel.by}`}
            {cert.cancel.reason && ` — ${cert.cancel.reason}`}.
          </Alert>
        )}

        {editing && <CorrectionForm cert={cert} onCancel={() => setEditing(false)} onSaved={(c) => (setCert(c), setEditing(false))} />}

        <Card>
          <h2 className="mb-3 text-lg font-bold text-ink-900">Dados</h2>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
            <Field label="Conclusão">{formatDate(cert.completionDate)}</Field>
            <Field label="Carga horária">
              {formatHours(cert.hours)} {cert.hoursOverride !== null && <Pill tone="warn">parcial</Pill>}
            </Field>
            <Field label="Número de registro">{cert.registrationLabel ?? "ao entrar num lote"}</Field>
            <Field label="Lote">
              {cert.batch ? (
                <Link href={`/lotes/${cert.batch.id}`} className="text-brand-700 hover:underline">
                  #{cert.batch.number}
                </Link>
              ) : (
                "—"
              )}
            </Field>
            <Field label="Assinado em">{cert.signedAt ? formatDateTime(cert.signedAt) : "—"}</Field>
            <Field label="Importação">
              {cert.import ? (
                <>
                  {cert.import.fileName}
                  <span className="block text-xs text-ink-400">
                    {formatDateTime(cert.import.createdAt)}
                    {cert.import.by && ` · ${cert.import.by}`}
                  </span>
                </>
              ) : (
                "—"
              )}
            </Field>
          </dl>
        </Card>

        {cert.printed && (
          <Card>
            <h2 className="mb-1 text-lg font-bold text-ink-900">Como foi impresso</h2>
            <p className="mb-3 text-sm text-ink-500">Congelado quando entrou no lote: é o que foi (ou será) assinado.</p>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <Field label="Nome">{cert.printed.name}</Field>
              <Field label="Curso">{cert.printed.course}</Field>
              <Field label="Carga">{formatHours(cert.printed.hours)}</Field>
              <Field label="Data">{cert.printed.date}</Field>
              {cert.templateVersion && (
                <Field label="Template">
                  {cert.templateVersion.templateName} · versão {cert.templateVersion.version}
                </Field>
              )}
            </dl>
          </Card>
        )}

        {source.length > 0 && (
          <Card>
            <h2 className="mb-3 text-lg font-bold text-ink-900">Linha da planilha</h2>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
              {source.map(([k, v]) => (
                <Field key={k} label={k}>
                  {String(v)}
                </Field>
              ))}
            </dl>
          </Card>
        )}

        <Card>
          <h2 className="mb-3 text-lg font-bold text-ink-900">Histórico</h2>
          <Timeline events={cert.history} />
        </Card>
      </PageBody>
    </>
  );
}

function CorrectionForm({
  cert,
  onSaved,
  onCancel,
}: {
  cert: CertificateDetail;
  onSaved: (c: CertificateDetail) => void;
  onCancel: () => void;
}) {
  const [hours, setHours] = useState(String(cert.hours).replace(".", ","));
  const [date, setDate] = useState(cert.completionDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await updateCertificate(cert.id, { hoursOverride: hours.trim() || null, completionDate: date }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Card>
      <form onSubmit={submit} className="space-y-4">
        <h2 className="text-lg font-bold text-ink-900">Corrigir certificado pendente</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Carga horária" hint="Igual à padrão do curso (ou vazio) = usa a padrão. Diferente = certificado parcial.">
            <input className={`${fieldClass} w-full`} inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} />
          </FormField>
          <FormField label="Data de conclusão">
            <input className={`${fieldClass} w-full`} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </FormField>
        </div>
        <p className="text-xs text-ink-400">
          O nome impresso vem do cadastro do aluno: corrija-o na{" "}
          <Link href={`/alunos/${cert.studentId}`} className="font-semibold text-brand-700 hover:underline">
            página do aluno
          </Link>
          .
        </p>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex gap-3">
          <Button type="submit" loading={busy}>
            Salvar
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            Cancelar
          </Button>
        </div>
      </form>
    </Card>
  );
}
