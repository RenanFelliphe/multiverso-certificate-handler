"use client";

// The font picker of the bar over a text and of the properties panel: the
// current family written in itself; a click opens the list with a search
// field (each name in its own font), arrows and Enter pick, and "Adicionar
// fonte…" opens the dialog (Google Fonts search or files).

import { useRef, useState } from "react";
import { FontUploadDialog } from "./dialogs";
import { Popover } from "./Popover";
import { cssFamily, resources } from "./resources";

const keyOf = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

export function FontPicker({
  family,
  onChange,
  variant = "panel",
  onDialogClose,
}: {
  family: string;
  onChange: (family: string) => void;
  /** "bar": the floating bar (h-7, narrow); "panel": the properties panel. */
  variant?: "bar" | "panel";
  /** After the add-font dialog closes (the bar gives the focus back to the text). */
  onDialogClose?: () => void;
}) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [active, setActive] = useState(0);
  /** The add-font dialog, with what was being searched (null = closed). */
  const [uploading, setUploading] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const known = resources.familyOf(family);

  const q = keyOf(filter.trim());
  const families = resources.fontFamilies.filter((f) => (f.active || f.family === known?.family) && (!q || keyOf(f.family).includes(q)));

  const close = () => {
    setOpen(false);
    setFilter("");
    setActive(0);
  };
  const pick = (name: string) => {
    close();
    if (name === known?.family) return;
    void resources.ensureFamily(name);
    onChange(name);
  };
  const show = () => {
    // previews: the regular of every family
    resources.fontFamilies.forEach((f) => void resources.ensureFonts([{ family: f.family, variant: "regular" }]));
    setOpen(true);
  };

  const bar = variant === "bar";
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Fonte"
        title={known ? family : `${family} (não cadastrada)`}
        onClick={() => (open ? close() : show())}
        className={`flex min-w-0 items-center gap-1 border border-ink-200 bg-white text-left ${
          bar ? "h-7 w-36 rounded-md px-1.5 text-xs" : "w-full rounded-lg px-2 py-1 text-sm"
        } ${open ? "border-brand-400" : ""}`}
      >
        <span className="min-w-0 flex-1 truncate" style={{ fontFamily: `"${cssFamily(family)}"` }}>
          {family}
          {!known && <span className="text-red-700"> (não cadastrada)</span>}
        </span>
        <svg aria-hidden viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 text-ink-400" fill="none" stroke="currentColor" strokeWidth={2.2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <Popover anchor={trigger} label="Escolher fonte" onClose={close} className="flex max-h-96 w-64 flex-col p-2">
          <input
            autoFocus
            placeholder="Pesquisar fonte…"
            aria-label="Pesquisar fonte"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(families.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const hit = families[active];
                if (hit) pick(hit.family);
              }
            }}
            className="mb-2 w-full rounded-lg border border-ink-200 px-2 py-1 text-sm outline-none focus:border-brand-400"
          />
          <ul role="listbox" aria-label="Fontes" className="min-h-0 flex-1 overflow-y-auto">
            {families.map((f, i) => (
              <li key={f.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={f.family === known?.family}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(f.family)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left ${i === active ? "bg-brand-50" : ""}`}
                >
                  <span className="truncate text-base text-ink-900" style={{ fontFamily: `"${cssFamily(f.family)}"` }}>
                    {f.family}
                  </span>
                  <span className="shrink-0 text-[10px] text-ink-400">
                    {f.family === known?.family ? "✓" : !f.active ? "desativada" : ""}
                  </span>
                </button>
              </li>
            ))}
            {families.length === 0 && <li className="px-2 py-2 text-xs text-ink-400">Nenhuma fonte cadastrada com esse nome.</li>}
          </ul>
          <button
            type="button"
            onClick={() => {
              const searched = filter.trim();
              close();
              setUploading(searched);
            }}
            className="mt-1 w-full rounded-lg border-t border-ink-100 px-2 pt-2 pb-1 text-left text-sm font-semibold text-brand-700 hover:bg-brand-50"
          >
            + Adicionar fonte…{q ? " (pesquisar no Google Fonts)" : ""}
          </button>
        </Popover>
      )}
      {uploading !== null && (
        <FontUploadDialog
          query={uploading}
          onClose={() => {
            setUploading(null);
            onDialogClose?.();
          }}
          onDone={(name) => {
            setUploading(null);
            void resources.ensureFamily(name);
            onChange(name);
          }}
        />
      )}
    </>
  );
}
