"use client";

// Menu to insert a variable (design §9: variables are picked, not typed).

import { useEffect, useRef, useState } from "react";
import { SYSTEM_VARIABLES, type TemplateDocument } from "@certificados/template-engine";

export function VariableMenu({ doc, onPick, label = "{ } Variável" }: { doc: TemplateDocument; onPick: (name: string) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const q = filter.trim().toLowerCase();
  const match = (name: string, text: string) => !q || name.includes(q) || text.toLowerCase().includes(q);
  const custom = doc.variables.filter((v) => match(v.name, v.label));
  const system = SYSTEM_VARIABLES.filter((v) => match(v.name, v.label));
  const pick = (name: string) => {
    onPick(name);
    setOpen(false);
    setFilter("");
  };
  const item = (name: string, text: string) => (
    <button
      key={name}
      type="button"
      onClick={() => pick(name)}
      className="flex w-full items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-brand-50"
    >
      <span className="font-mono text-xs text-brand-700">{`{${name}}`}</span>
      <span className="truncate text-xs text-ink-500">{text}</span>
    </button>
  );

  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="h-7 rounded-md px-2 text-xs font-semibold text-brand-700 hover:bg-brand-50">
        {label}
      </button>
      {open && (
        <div className="absolute top-full right-0 z-40 mt-1 max-h-80 w-72 overflow-y-auto rounded-xl border border-ink-200 bg-white p-2 shadow-xl">
          <input
            autoFocus
            placeholder="Filtrar…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="mb-2 w-full rounded-lg border border-ink-200 px-2 py-1 text-sm"
          />
          {custom.length > 0 && (
            <>
              <p className="px-2 pt-1 text-[10px] font-semibold tracking-wider text-ink-400 uppercase">Deste template</p>
              {custom.map((v) => item(v.name, v.label || v.source.kind))}
            </>
          )}
          <p className="px-2 pt-2 text-[10px] font-semibold tracking-wider text-ink-400 uppercase">Do sistema</p>
          {system.map((v) => item(v.name, v.label))}
          {custom.length === 0 && system.length === 0 && <p className="px-2 py-2 text-xs text-ink-400">Nenhuma variável.</p>}
        </div>
      )}
    </div>
  );
}
