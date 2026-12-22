"use client";

// Tools (docs/ferramentas-pdf/design.md): generate, split and merge PDFs,
// one section at a time (?secao=generate|separate|merge; ?repetir=<run> opens
// a run of the history configured). Until M11 this was the start page.

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { GenerateFlow } from "@/components/GenerateFlow";
import { DbGenerate } from "@/components/DbGenerate";
import { Alert } from "@/components/ui";
import { getToolRun, type CertificateOrder, type CertificateSelectionFilters, type ToolRun } from "@/lib/tools";
import type { GenerateFormat } from "@/lib/api";
import type { SplitConfig } from "@certificados/page-planner";
import type { MergeRepeat } from "@/components/MergeTool";
import { SplitTool } from "@/components/SplitTool";
import { MergeTool } from "@/components/MergeTool";
import { AppShell } from "@/components/AppShell";
import { MountainArt, PARTNERS } from "@/components/brand";
import { RequireAuth } from "@/lib/auth";

const SECTIONS = [
  {
    id: "generate",
    step: "01",
    label: "Gerar PDFs",
    hint: "Do banco ou de uma planilha",
    eyebrow: "Ferramentas",
    title: "Gerar PDFs",
    description:
      "Gere certificados a partir dos já cadastrados no sistema (assinados ou não) ou de uma planilha avulsa, separados em ZIP ou num PDF só. A emissão oficial continua em Importar → Lotes de assinatura.",
  },
  {
    id: "separate",
    step: "02",
    label: "Separar PDF",
    hint: "Retorno Certisign e outros",
    eyebrow: "Etapa 2 de 2 · Entrega",
    title: "Separar PDF",
    description:
      "Divida qualquer PDF escolhendo o papel de cada página. Para o PDF devolvido pelo Portal Certisign, use a predefinição “Retorno Certisign”: um arquivo por aluno, com o protocolo e o QR Code anexados.",
  },
  {
    id: "merge",
    step: "+",
    label: "Agrupar PDFs",
    hint: "Juntar vários em um",
    eyebrow: "Ferramentas",
    title: "Agrupar PDFs",
    description:
      "Junte PDFs na ordem que quiser — arraste, ordene por nome, duplique ou remova itens. PDFs assinados (criptografados) são tratados automaticamente.",
  },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

const isSection = (value: string | null): value is SectionId => SECTIONS.some((s) => s.id === value);

const JOURNEY = ["Planilha de aprovados", "PDF único", "Assinatura Certisign", "Certificado por aluno"];

export default function ToolsPage() {
  return (
    <RequireAuth>
      <Suspense>
        <Home />
      </Suspense>
    </RequireAuth>
  );
}

function Home() {
  const searchParams = useSearchParams();
  const initial = searchParams.get("secao");
  const [active, setActive] = useState<SectionId>(isSection(initial) ? initial : "generate");
  const section = SECTIONS.find((s) => s.id === active)!;

  // "Repetir" from the history (/ferramentas/historico): the tool opens configured.
  const repeatId = searchParams.get("repetir");
  const [repeat, setRepeat] = useState<ToolRun | null>(null);
  const [repeatError, setRepeatError] = useState<string | null>(null);
  useEffect(() => {
    if (!repeatId) return;
    getToolRun(repeatId).then(setRepeat, (err: Error) => setRepeatError(err.message));
  }, [repeatId]);
  const repeatOf = (tool: ToolRun["tool"]) => (repeat && repeat.tool === tool ? repeat : null);
  const generateRepeat = repeatOf("generate");
  const splitRepeat = repeatOf("split");
  const mergeRepeat = repeatOf("merge");

  // Coming from the "Certificados" list: database source with its filters.
  const fromList: CertificateSelectionFilters = {};
  for (const key of ["course", "edition", "status", "q"] as const) {
    const value = searchParams.get(key);
    if (value) fromList[key] = value;
  }
  const startWithDb = searchParams.get("origem") === "banco" || generateRepeat?.settings.source === "database";

  const select = (id: SectionId) => {
    setActive(id);
    window.history.replaceState(null, "", id === "generate" ? "/ferramentas" : `/ferramentas?secao=${id}`);
  };

  return (
    <AppShell tool={{ active, onSelect: select }}>
      {/* Section header */}
      <header className="relative overflow-hidden border-b border-ink-200 bg-gradient-to-br from-white via-leaf-50 to-brand-50">
        <MountainArt className="pointer-events-none absolute right-0 bottom-0 h-40 w-[34rem] max-w-[70%] opacity-35 sm:h-48" />
        <div className="relative mx-auto max-w-6xl px-6 py-8 sm:px-10 sm:py-10">
          <p className="text-xs font-semibold tracking-[0.2em] text-brand-600 uppercase">{section.eyebrow}</p>
          <h1 className="mt-2 font-serif text-3xl text-ink-900 sm:text-4xl">{section.title}</h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-600 sm:text-base">{section.description}</p>

          {active === "separate" && (
            <ol className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-2 text-xs font-medium">
              {JOURNEY.map((label, i) => {
                const done = i < 2;
                const highlight = i >= 2;
                return (
                  <li key={label} className="flex items-center gap-2">
                    <span
                      className={`rounded-full border px-3 py-1 backdrop-blur-sm ${
                        highlight
                          ? "border-brand-300 bg-white/80 text-brand-800"
                          : done
                            ? "border-leaf-300 bg-leaf-50/80 text-leaf-700"
                            : "border-ink-200 bg-white/50 text-ink-400"
                      }`}
                    >
                      {done && <span aria-hidden>✓ </span>}
                      {label}
                    </span>
                    {i < JOURNEY.length - 1 && (
                      <span aria-hidden className="text-ink-300">
                        →
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </header>

      {/* Hidden instead of unmounted, so switching sections keeps each flow's state. */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8 sm:px-10">
        {repeatError && (
          <div className="mb-6">
            <Alert kind="error">Não consegui abrir a execução para repetir: {repeatError}</Alert>
          </div>
        )}
        <div hidden={active !== "generate"}>
          {repeatId && !repeat && !repeatError ? null : (
            <GenerateTool
              key={generateRepeat?.id ?? "new"}
              startWithDb={startWithDb}
              initialFilters={fromList}
              repeat={generateRepeat}
              onGoToSeparate={() => select("separate")}
            />
          )}
        </div>
        <div hidden={active !== "separate"}>
          <SplitTool
            key={splitRepeat?.id ?? "new"}
            repeat={
              splitRepeat?.settings.config
                ? { config: splitRepeat.settings.config as SplitConfig, sourceFileName: String(splitRepeat.settings.sourceFileName ?? "") }
                : null
            }
          />
        </div>
        <div hidden={active !== "merge"}>
          <MergeTool key={mergeRepeat?.id ?? "new"} repeat={mergeRepeat ? (mergeRepeat.settings as unknown as MergeRepeat) : null} />
        </div>
      </main>

      <footer className="border-t border-ink-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-4 text-xs text-ink-500 sm:px-10">
          <p>
            <span className="font-semibold text-ink-700">Rio Pomba Valley</span> · Programa do Instituto Energisa ·
            Cataguases, MG
          </p>
          <p className="lg:hidden">{PARTNERS.map((p) => p.name).join(" · ")}</p>
        </div>
      </footer>
    </AppShell>
  );
}

/** The generator with its two sources (docs/ferramentas-pdf/design.md §4). */
function GenerateTool({
  startWithDb,
  initialFilters,
  repeat,
  onGoToSeparate,
}: {
  startWithDb: boolean;
  initialFilters: CertificateSelectionFilters;
  repeat: ToolRun | null;
  onGoToSeparate: () => void;
}) {
  const [source, setSource] = useState<"database" | "csv">(startWithDb ? "database" : "csv");
  const dbRepeat =
    repeat?.settings.source === "database"
      ? {
          certificateIds: repeat.settings.certificateIds as string[] | undefined,
          filters: repeat.settings.filters as CertificateSelectionFilters | undefined,
          format: repeat.settings.format as GenerateFormat,
          order: repeat.settings.order as CertificateOrder,
        }
      : null;
  const tab = (value: "database" | "csv", label: string, hint: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={source === value}
      onClick={() => setSource(value)}
      className={`rounded-xl border px-4 py-2.5 text-left text-sm transition-colors ${
        source === value ? "border-brand-400 bg-brand-50 text-brand-800" : "border-ink-200 bg-white text-ink-600 hover:bg-ink-50"
      }`}
    >
      <span className="block font-semibold">{label}</span>
      <span className="block text-xs opacity-75">{hint}</span>
    </button>
  );
  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Origem dos certificados" className="flex flex-wrap gap-3">
        {tab("database", "Certificados do banco", "Assinados e pendentes, por curso, edição, aluno…")}
        {tab("csv", "Planilha avulsa (CSV)", "Gera na hora, sem gravar no banco")}
      </div>
      {repeat?.settings.source === "csv" && source === "csv" && (
        <Alert kind="info">
          Repetindo uma geração por planilha{repeat.inputs[0]?.name ? ` (${String(repeat.inputs[0].name)})` : ""}: envie a planilha de novo — os
          arquivos de entrada não ficam guardados.
        </Alert>
      )}
      <div hidden={source !== "database"}>
        <DbGenerate initialFilters={initialFilters} repeat={dbRepeat} />
      </div>
      <div hidden={source !== "csv"}>
        <GenerateFlow onGoToSeparate={onGoToSeparate} />
      </div>
    </div>
  );
}
