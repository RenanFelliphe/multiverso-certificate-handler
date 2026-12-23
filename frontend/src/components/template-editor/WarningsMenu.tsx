"use client";

// The page's warnings (docs/templates/design.md §15.1), like a social
// network's notifications: a bell in the top bar with the count of active
// warnings opens a dropdown. A pill switch flips the list between
// "Ativos" and "Ignorados". The ✕ of an active warning ignores it for that
// element, after a confirmation; an ignored one is restored from its list.
// Clicking a warning selects its element on the page.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { icon } from "./panels";
import type { EditorStore } from "./store";
import { setWarningIgnored, type EditorWarning } from "./warnings";

const BELL = "M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0";
const CLOSE = "M6 6l12 12M18 6 6 18";

type Tab = "active" | "ignored";

export function WarningsMenu({ store, warnings, pageLabel }: { store: EditorStore; warnings: EditorWarning[]; pageLabel: string | null }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("active");
  const [confirming, setConfirming] = useState<EditorWarning | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const active = warnings.filter((w) => !w.ignored);
  const ignored = warnings.filter((w) => w.ignored);
  const high = active.some((w) => w.severity === "high");

  // a click outside or Escape closes it (not while the confirmation is open: it sits outside)
  useEffect(() => {
    if (!open || confirming) return;
    // pointerdown: a drag that cancels its pointerdown (a panel's edge) sends no mousedown
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    // Escape closes only the menu (not the selection on the page)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, confirming]);

  const toggle = () => {
    if (!open) setTab("active");
    setOpen(!open);
  };

  const select = (w: EditorWarning) => {
    if (!w.elementId) return;
    store.select([w.elementId]);
    setOpen(false);
  };

  const list = tab === "active" ? active : ignored;
  const title = active.length > 0 ? `${active.length} aviso(s) nesta página` : ignored.length > 0 ? `Sem avisos ativos · ${ignored.length} ignorado(s)` : "Sem avisos nesta página";

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        title={title}
        aria-label={title}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={toggle}
        className={`relative flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-ink-100 ${open ? "bg-ink-100 text-ink-900" : "text-ink-600"}`}
      >
        {icon(BELL)}
        {active.length > 0 && (
          <span
            aria-hidden
            className={`absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none font-bold text-white tabular-nums ring-2 ring-white ${high ? "bg-red-500" : "bg-amber-500"}`}
          >
            {active.length > 99 ? "99+" : active.length}
          </span>
        )}
      </button>

      {open && (
        <div role="dialog" aria-label="Avisos" className="absolute top-full right-0 z-50 mt-2 w-96 max-w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-xl">
          <div className="flex items-center justify-between gap-3 px-4 pt-3.5 pb-3">
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink-900">Avisos</p>
              {pageLabel && <p className="truncate text-[11px] text-ink-500">{pageLabel}</p>}
            </div>
            {/* the two lists take turns: a pill switch */}
            <div role="tablist" aria-label="Lista de avisos" className="flex shrink-0 rounded-full bg-ink-100 p-0.5">
              <TabPill selected={tab === "active"} onClick={() => setTab("active")} count={active.length}>
                Ativos
              </TabPill>
              <TabPill selected={tab === "ignored"} onClick={() => setTab("ignored")} count={ignored.length}>
                Ignorados
              </TabPill>
            </div>
          </div>

          <div role="tabpanel" className="max-h-[60vh] overflow-y-auto border-t border-ink-100">
            {list.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-ink-500">{tab === "active" ? "Nenhum aviso ativo nesta página." : "Nenhum aviso ignorado."}</p>
            ) : (
              <ul className="divide-y divide-ink-100">
                {list.map((w) => (
                  <li key={w.key} className="group flex items-start gap-3 px-4 py-3 transition-colors hover:bg-ink-50">
                    <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${tab === "ignored" ? "bg-ink-300" : w.severity === "high" ? "bg-red-500" : "bg-amber-500"}`} />
                    <button
                      type="button"
                      disabled={!w.elementId}
                      onClick={() => select(w)}
                      title={w.elementId ? "Selecionar na página" : undefined}
                      className="min-w-0 flex-1 text-left text-sm disabled:cursor-default"
                    >
                      <span className={`block truncate font-semibold ${tab === "ignored" ? "text-ink-500" : "text-ink-900"}`}>{w.name}</span>
                      <span className={`block ${tab === "ignored" ? "text-ink-400" : "text-ink-600"}`}>{w.message}</span>
                    </button>
                    {tab === "ignored" ? (
                      <button
                        type="button"
                        onClick={() => setWarningIgnored(store, w.elementId!, w.code, false)}
                        className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-brand-700 transition-colors hover:bg-brand-50"
                      >
                        Restaurar
                      </button>
                    ) : w.ignorable ? (
                      <button
                        type="button"
                        title="Ignorar aviso"
                        aria-label={`Ignorar o aviso de ${w.name}`}
                        onClick={() => setConfirming(w)}
                        className="-mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-300 transition-colors group-hover:text-ink-500 hover:bg-ink-200/60 hover:text-ink-800"
                      >
                        {icon(CLOSE, "h-4 w-4")}
                      </button>
                    ) : (
                      <span
                        title="Este aviso impede a emissão do certificado: não dá para ignorar, precisa ser corrigido."
                        className="shrink-0 rounded-full border border-ink-200 bg-ink-100 px-2 py-0.5 text-[11px] font-semibold text-ink-500"
                      >
                        corrigir
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {confirming && (
        <ConfirmDialog
          title="Ignorar este aviso?"
          confirmLabel="Ignorar aviso"
          onConfirm={async () => {
            setWarningIgnored(store, confirming.elementId!, confirming.code, true);
            setConfirming(null);
          }}
          onClose={() => setConfirming(null)}
        >
          <p>
            O aviso <strong>“{confirming.message}”</strong> não vai mais aparecer para o elemento <strong>{confirming.name}</strong>.
          </p>
          <p className="text-ink-500">
            Vale só para este aviso neste elemento: os outros avisos dele, e este mesmo aviso em outros elementos, continuam aparecendo. Fica
            guardado no template, para todos que o editam. Dá para restaurar em Avisos › Ignorados.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function TabPill({ selected, onClick, count, children }: { selected: boolean; onClick: () => void; count: number; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${selected ? "bg-white text-ink-900 shadow-sm" : "text-ink-500 hover:text-ink-800"}`}
    >
      {children}
      <span className={`rounded-full px-1.5 text-[10px] tabular-nums ${selected ? "bg-ink-100 text-ink-600" : "bg-ink-200/70 text-ink-500"}`}>{count}</span>
    </button>
  );
}
