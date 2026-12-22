"use client";

// Generator from the certificates of the database (plan F6,
// docs/ferramentas-pdf/design.md §4): choose by filters or checkboxes,
// ZIP in folders Curso/Edição/ or one PDF in the chosen order. Signed ones
// come from the Storage; the others are drawn by the template and named
// "-sem-assinatura" (not official documents).

import { useState } from "react";
import type { CertificateSummary } from "@/lib/certificates";
import { useJobRunner } from "@/lib/jobs";
import {
  startDbGenerateJob,
  type CertificateOrder,
  type CertificateSelectionFilters,
  type DbGenerateResponse,
} from "@/lib/tools";
import type { GenerateFormat } from "@/lib/api";
import { CertificatePicker } from "./CertificatePicker";
import { JobStatus } from "./JobStatus";
import { Alert, Button, Card, DownloadButton, FailureList, StepTitle } from "./ui";

type Scope = "selected" | "filters" | "repeat";

export function DbGenerate({
  initialFilters = {},
  repeat,
}: {
  initialFilters?: CertificateSelectionFilters;
  /** "Repetir" from the history: the same certificates, in the same order. */
  repeat?: { certificateIds?: string[]; filters?: CertificateSelectionFilters; format?: GenerateFormat; order?: CertificateOrder } | null;
}) {
  const [filters, setFilters] = useState<CertificateSelectionFilters>(repeat?.filters ?? initialFilters);
  const [selected, setSelected] = useState<Map<string, CertificateSummary>>(new Map());
  const [scope, setScope] = useState<Scope>(repeat?.certificateIds ? "repeat" : "filters");
  const [format, setFormat] = useState<GenerateFormat>(repeat?.format ?? "zip");
  const [order, setOrder] = useState<CertificateOrder>(repeat?.order && repeat.order !== "manual" ? repeat.order : "course");
  const runner = useJobRunner("generate-db");
  const [result, setResult] = useState<DbGenerateResponse | null>(null);

  const hasFilter = Object.entries(filters).some(([k, v]) => k !== "status" && v);
  const canRun =
    scope === "repeat" ? Boolean(repeat?.certificateIds?.length) : scope === "selected" ? selected.size > 0 : hasFilter;

  const onRun = async () => {
    setResult(null);
    try {
      const done = await runner.run(() =>
        startDbGenerateJob(
          scope === "repeat"
            ? { format, order: "manual", certificateIds: repeat!.certificateIds }
            : scope === "selected"
              ? { format, order, certificateIds: [...selected.keys()] }
              : { format, order, filters }
        )
      );
      setResult(done.result as unknown as DbGenerateResponse);
    } catch {
      // shown by <JobStatus>
    }
  };

  const unsigned = result ? result.successes.filter((s) => s.signed === false).length : 0;

  return (
    <div className="space-y-6">
      <Card>
        <StepTitle
          number={1}
          title="Escolha os certificados"
          description="Filtre por curso, edição, status ou aluno. Gere todos os que os filtros trazem, ou marque só alguns. Certificados cancelados nunca entram."
        />
        {repeat?.certificateIds && (
          <label className="mb-4 flex items-center gap-2 text-sm text-ink-700">
            <input type="radio" className="accent-brand-600" checked={scope === "repeat"} onChange={() => setScope("repeat")} />
            Os mesmos {repeat.certificateIds.length} certificados da execução repetida, na mesma ordem
          </label>
        )}
        <CertificatePicker
          filters={filters}
          onFilters={setFilters}
          selected={selected}
          onSelected={(next) => {
            setSelected(next);
            if (next.size > 0) setScope("selected");
          }}
        />
        <div className="mt-4 flex flex-wrap gap-6 text-sm text-ink-700">
          <label className="flex items-center gap-2">
            <input type="radio" className="accent-brand-600" checked={scope === "filters"} onChange={() => setScope("filters")} />
            Todos os que os filtros trazem
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              className="accent-brand-600"
              checked={scope === "selected"}
              disabled={selected.size === 0}
              onChange={() => setScope("selected")}
            />
            Só os {selected.size} marcados
          </label>
        </div>
        {scope === "filters" && !hasFilter && (
          <p className="mt-2 text-xs text-amber-700">Escolha pelo menos um filtro (curso, edição, aluno…) para gerar por filtro.</p>
        )}
      </Card>

      <Card>
        <StepTitle number={2} title="Saída" />
        <div className="grid gap-6 sm:grid-cols-2">
          <fieldset className="space-y-2 text-sm text-ink-700">
            <legend className="mb-2 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">Formato</legend>
            <label className="flex items-center gap-2">
              <input type="radio" className="accent-brand-600" checked={format === "zip"} onChange={() => setFormat("zip")} />
              Separados — ZIP com um PDF por certificado, em pastas Curso/Edição
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" className="accent-brand-600" checked={format === "merged"} onChange={() => setFormat("merged")} />
              Unificados — um PDF só
            </label>
          </fieldset>
          <fieldset className="space-y-2 text-sm text-ink-700" disabled={scope === "repeat"}>
            <legend className="mb-2 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">Ordem</legend>
            <label className="flex items-center gap-2">
              <input type="radio" className="accent-brand-600" checked={order === "course"} onChange={() => setOrder("course")} />
              Por curso e edição, depois aluno
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" className="accent-brand-600" checked={order === "name"} onChange={() => setOrder("name")} />
              Alfabética por aluno
            </label>
          </fieldset>
        </div>
        <p className="mt-4 text-xs text-ink-500">
          Assinados saem como o PDF final do Certisign. Pendentes e em lote são desenhados pelo template e recebem o sufixo
          “-sem-assinatura”: não são documentos oficiais.
        </p>
        <div className="mt-5 flex items-center gap-3">
          <Button onClick={onRun} loading={runner.busy} disabled={!canRun}>
            {runner.busy ? "Gerando…" : "Gerar PDFs"}
          </Button>
        </div>
        <div className="mt-4 space-y-3">
          <JobStatus<DbGenerateResponse> runner={runner} onDone={setResult} />
          {result && (
            <>
              {result.download ? (
                <Alert kind="success">
                  <p className="mb-3 font-medium">
                    {result.successes.length} certificado{result.successes.length === 1 ? "" : "s"} gerado
                    {result.successes.length === 1 ? "" : "s"}
                    {unsigned > 0 ? ` (${unsigned} sem assinatura)` : ""}.
                  </p>
                  <DownloadButton download={result.download} />
                </Alert>
              ) : (
                <Alert kind="error">Nenhum certificado pôde ser gerado.</Alert>
              )}
              <FailureList
                title="Não gerados"
                items={result.failures.map((f, i) => ({ key: String(i), label: `${f.name} (${f.course})`, reason: f.reason }))}
              />
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
