"use client";

// Menu to insert a variable (design §9: variables are picked, not typed).
// A Popover (Popover.tsx): opened from the bar over the text, it is never
// cut by the edges of the canvas.

import { useRef, useState } from "react";
import { SYSTEM_VARIABLES, type TemplateDocument } from "@certificados/template-engine";
import { Popover } from "./Popover";

/** The variable mark (braces around an x), wherever a variable is inserted. */
export function VariableIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M8 4c-2 0-3 1-3 3v2c0 1.5-1 3-2 3 1 0 2 1.5 2 3v2c0 2 1 3 3 3" />
      <path d="M16 4c2 0 3 1 3 3v2c0 1.5 1 3 2 3-1 0-2 1.5-2 3v2c0 2-1 3-3 3" />
      <path d="m9.5 9 5 6M14.5 9l-5 6" />
    </svg>
  );
}

export function VariableMenu({ doc, onPick }: { doc: TemplateDocument; onPick: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    setFilter("");
  };
  const q = filter.trim().toLowerCase();
  const match = (name: string, text: string) => !q || name.includes(q) || text.toLowerCase().includes(q);
  const custom = doc.variables.filter((v) => match(v.name, v.label));
  const system = SYSTEM_VARIABLES.filter((v) => match(v.name, v.label));
  const pick = (name: string) => {
    close();
    onPick(name);
  };
  const item = (name: string, text: string) => (
    <button
      key={name}
      type="button"
      onClick={() => pick(name)}
      className="flex w-full items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-brand-50 focus-visible:bg-brand-50 focus-visible:outline-none"
    >
      <span className="shrink-0 font-mono text-xs text-brand-700">{`{${name}}`}</span>
      <span className="truncate text-xs text-ink-500">{text}</span>
    </button>
  );

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Inserir variável"
        title="Inserir variável"
        onClick={() => (open ? close() : setOpen(true))}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-brand-700 transition-colors hover:bg-brand-50 ${open ? "bg-brand-50" : ""}`}
      >
        <VariableIcon />
      </button>
      {open && (
        <Popover anchor={trigger} align="end" label="Inserir variável" onClose={close} className="max-h-80 w-72 p-2">
          <input
            autoFocus
            placeholder="Filtrar…"
            aria-label="Filtrar variáveis"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              // Enter takes the only match
              const only = [...custom.map((v) => v.name), ...system.map((v) => v.name)];
              if (e.key === "Enter" && only.length === 1) {
                e.preventDefault();
                pick(only[0]);
              }
            }}
            className="mb-2 w-full rounded-lg border border-ink-200 px-2 py-1 text-sm outline-none focus:border-brand-400"
          />
          {custom.length > 0 && (
            <>
              <p className="px-2 pt-1 text-[10px] font-semibold tracking-wider text-ink-400 uppercase">Deste template</p>
              {custom.map((v) => item(v.name, v.label || v.source.kind))}
            </>
          )}
          {system.length > 0 && <p className="px-2 pt-2 text-[10px] font-semibold tracking-wider text-ink-400 uppercase">Do sistema</p>}
          {system.map((v) => item(v.name, v.label))}
          {custom.length === 0 && system.length === 0 && <p className="px-2 py-2 text-xs text-ink-400">Nenhuma variável.</p>}
        </Popover>
      )}
    </>
  );
}
