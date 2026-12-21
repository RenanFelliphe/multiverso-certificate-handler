"use client";

import { useState } from "react";
import { GenerateFlow } from "@/components/GenerateFlow";
import { SplitTool } from "@/components/SplitTool";
import { MergeTool } from "@/components/MergeTool";
import { Logo, MountainArt, PARTNERS } from "@/components/brand";
import { UserMenu } from "@/components/UserMenu";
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

const JOURNEY = ["Planilha de aprovados", "PDF único", "Assinatura Certisign", "Certificado por aluno"];

export default function HomePage() {
  return (
    <RequireAuth>
      <Home />
    </RequireAuth>
  );
}

function Home() {
  const [active, setActive] = useState<SectionId>("generate");
  const section = SECTIONS.find((s) => s.id === active)!;

  return (
    <div className="flex min-h-full flex-1 flex-col lg:flex-row">
      {/* Sidebar (desktop) / top bar (mobile) */}
      <aside className="relative z-10 flex shrink-0 flex-col border-b border-ink-200 bg-white lg:sticky lg:top-0 lg:h-screen lg:w-72 lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between gap-4 px-6 pt-6 pb-4 lg:block lg:px-7 lg:pt-8">
          <Logo className="w-28 lg:w-40" preload />
          <p className="text-right text-[11px] font-semibold tracking-[0.18em] text-brand-600 uppercase lg:mt-6 lg:text-left">
            Central de
            <br className="hidden lg:block" /> Certificados
          </p>
        </div>

        <nav aria-label="Seções" className="flex gap-1 overflow-x-auto px-4 pb-3 lg:mt-2 lg:flex-col lg:gap-1 lg:px-4">
          <p className="hidden px-3 pb-1 text-[11px] font-semibold tracking-wider text-ink-400 uppercase lg:block">
            Fluxo de emissão
          </p>
          {SECTIONS.map((s) => {
            const current = s.id === active;
            return (
              <div key={s.id} className="contents">
                {s.id === "merge" && (
                  <p className="hidden px-3 pt-4 pb-1 text-[11px] font-semibold tracking-wider text-ink-400 uppercase lg:block">
                    Ferramentas
                  </p>
                )}
                <button
                  type="button"
                  aria-current={current ? "page" : undefined}
                  onClick={() => setActive(s.id)}
                  className={`group flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    current ? "bg-brand-50 text-brand-800" : "text-ink-600 hover:bg-ink-50 hover:text-ink-900"
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold tabular-nums transition-colors ${
                      current ? "bg-brand-500 text-white" : "bg-ink-100 text-ink-500 group-hover:bg-ink-200"
                    }`}
                  >
                    {s.step}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold whitespace-nowrap">{s.label}</span>
                    <span className="hidden text-xs text-ink-400 lg:block">{s.hint}</span>
                  </span>
                </button>
              </div>
            );
          })}
        </nav>

        <div className="border-t border-ink-100 px-4 py-3 lg:hidden">
          <UserMenu />
        </div>

        <div className="mt-auto hidden px-7 pb-7 lg:block">
          <MountainArt className="mb-5 h-16 w-full opacity-80" />
          <dl className="space-y-2 text-xs">
            {PARTNERS.map((p) => (
              <div key={p.role}>
                <dt className="text-[10px] font-semibold tracking-wider text-ink-400 uppercase">{p.role}</dt>
                <dd className="font-medium text-ink-700">{p.name}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-6 border-t border-ink-100 pt-4">
            <UserMenu />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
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
            <GenerateFlow onGoToSeparate={() => setActive("separate")} />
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
      </div>
    </div>
  );
}
