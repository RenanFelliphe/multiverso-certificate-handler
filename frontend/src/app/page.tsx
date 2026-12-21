"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { GenerateFlow } from "@/components/GenerateFlow";
import { SplitTool } from "@/components/SplitTool";
import { MergeTool } from "@/components/MergeTool";
import { AppShell } from "@/components/AppShell";
import { MountainArt, PARTNERS } from "@/components/brand";
import { RequireAuth } from "@/lib/auth";

const SECTIONS = [
  {
    id: "generate",
    step: "01",
    label: "Emitir certificados",
    hint: "Planilha → PDF para assinar",
    eyebrow: "Etapa 1 de 2 · Emissão",
    title: "Emitir certificados",
    description:
      "Envie a planilha de aprovados de um ou mais cursos do ecossistema, confira os alunos e gere os certificados no modelo oficial do Rio Pomba Valley.",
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

export default function HomePage() {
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

  const select = (id: SectionId) => {
    setActive(id);
    window.history.replaceState(null, "", id === "generate" ? "/" : `/?secao=${id}`);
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

          {active !== "merge" && (
            <ol className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-2 text-xs font-medium">
              {JOURNEY.map((label, i) => {
                const done = active === "separate" ? i < 2 : false;
                const highlight = active === "generate" ? i <= 1 : i >= 2;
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
        <div hidden={active !== "generate"}>
          <GenerateFlow onGoToSeparate={() => select("separate")} />
        </div>
        <div hidden={active !== "separate"}>
          <SplitTool />
        </div>
        <div hidden={active !== "merge"}>
          <MergeTool />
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
