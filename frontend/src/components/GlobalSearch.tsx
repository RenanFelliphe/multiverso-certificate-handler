"use client";

// Global search (docs/cursos-alunos-dashboards/design.md §9.1,
// docs/navegacao.md §1): a field at the top of the menu; Ctrl+K or "/"
// opens it anywhere. Students (also by former names), courses, editions
// and verification codes, grouped by type; Enter opens the first result,
// arrows move between them.

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Pill, Spinner } from "@/components/ui";
import { CERTIFICATE_STATUS } from "@/lib/catalog";
import { search, statusTone, type SearchResults } from "@/lib/certificates";

interface Hit {
  href: string;
  title: string;
  detail: string;
  tag?: { label: string; tone: "neutral" | "good" | "muted" | "warn" };
}

function hits(results: SearchResults | null): { group: string; items: Hit[] }[] {
  if (!results) return [];
  return [
    {
      group: "Alunos",
      items: results.students.map((s) => ({
        href: `/alunos/${s.id}`,
        title: s.name,
        detail: [s.detail, s.via && `antes “${s.via}”`].filter(Boolean).join(" · "),
      })),
    },
    {
      group: "Cursos",
      items: results.courses.map((c) => ({
        href: `/cursos/${c.id}`,
        title: c.name,
        detail: "",
        tag: c.active ? undefined : { label: "inativo", tone: "muted" as const },
      })),
    },
    {
      group: "Edições",
      items: results.editions.map((e) => ({
        href: `/cursos/${e.courseId}#edicao-${e.id}`,
        title: e.name,
        detail: e.courseName,
        tag: e.status === "closed" ? { label: "encerrada", tone: "muted" as const } : undefined,
      })),
    },
    {
      group: "Códigos de verificação",
      items: results.certificates.map((c) => ({
        href: `/certificados/${c.id}`,
        title: c.code,
        detail: `${c.studentName} · ${c.courseName} · ${c.editionName}`,
        tag: { label: CERTIFICATE_STATUS[c.status], tone: statusTone(c.status) },
      })),
    },
  ].filter((g) => g.items.length > 0);
}

export function GlobalSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full shrink-0 items-center justify-between gap-3 rounded-xl border border-ink-200 bg-ink-50/60 px-3 py-2 text-left text-sm text-ink-500 hover:border-brand-300 hover:bg-white"
      >
        <span className="flex items-center gap-2">
          <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-4.3-4.3M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z" />
          </svg>
          Buscar…
        </span>
        <kbd className="hidden rounded border border-ink-200 bg-white px-1.5 text-[10px] font-semibold text-ink-400 lg:inline">Ctrl K</kbd>
      </button>
      {open && (
        <SearchDialog
          onClose={() => setOpen(false)}
          onOpen={(href) => {
            setOpen(false);
            router.push(href);
          }}
        />
      )}
    </>
  );
}

function SearchDialog({ onClose, onOpen }: { onClose: () => void; onOpen: (href: string) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      search(text, controller.signal)
        .then((r) => {
          setResults(r);
          setError(null);
          setCursor(0);
        })
        .catch((err: Error) => {
          if (!controller.signal.aborted) setError(err.message);
        })
        .finally(() => !controller.signal.aborted && setLoading(false));
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q]);

  const groups = useMemo(() => (q.trim().length < 2 ? [] : hits(results)), [results, q]);
  const flat = groups.flatMap((g) => g.items);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, flat.length - 1));
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    }
    if (e.key === "Enter" && flat[cursor]) onOpen(flat[cursor].href);
  };

  // Position of each group's first item in `flat`.
  const offsets = groups.map((_, i) => groups.slice(0, i).reduce((n, g) => n + g.items.length, 0));
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Busca"
      className="fixed inset-0 z-50 flex items-start justify-center bg-ink-900/50 p-4 pt-[10vh] backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div className="w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-ink-200 px-4 py-3">
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            placeholder="Aluno, curso, edição ou código de verificação"
            className="w-full bg-transparent text-base text-ink-900 placeholder:text-ink-400 focus:outline-none"
            aria-label="Buscar"
          />
          {loading && <Spinner />}
        </div>
        <div className="max-h-[60vh] overflow-y-auto p-2">
          {error && <p className="px-3 py-4 text-sm text-red-700">{error}</p>}
          {q.trim().length < 2 ? (
            <p className="px-3 py-4 text-sm text-ink-400">Digite pelo menos 2 letras. Tolera acentos e pequenos erros de digitação.</p>
          ) : groups.length === 0 && !loading && results ? (
            <p className="px-3 py-4 text-sm text-ink-500">Nada encontrado para “{q.trim()}”.</p>
          ) : (
            groups.map((g, gi) => (
              <div key={g.group} className="mb-2">
                <p className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-ink-400 uppercase">{g.group}</p>
                {g.items.map((item, ii) => {
                  const mine = offsets[gi] + ii;
                  const current = mine === cursor;
                  return (
                    <button
                      key={item.href}
                      type="button"
                      onMouseEnter={() => setCursor(mine)}
                      onClick={() => onOpen(item.href)}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left ${
                        current ? "bg-brand-50 text-brand-900" : "text-ink-800"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{item.title}</span>
                        {item.detail && <span className="block truncate text-xs text-ink-500">{item.detail}</span>}
                      </span>
                      {item.tag && <Pill tone={item.tag.tone}>{item.tag.label}</Pill>}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
        <p className="border-t border-ink-100 px-4 py-2 text-[11px] text-ink-400">Enter abre · ↑↓ navega · Esc fecha</p>
      </div>
    </div>
  );
}
