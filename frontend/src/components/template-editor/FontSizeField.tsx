"use client";

// The font size control, the same in the bar over a text and in the
// properties panel:  [ n ][▲▼]
//   - a click on n opens the list of common sizes;
//   - a second click on n (list open) turns it into a field: any size from
//     1 to 400 pt, Enter or leaving the field applies it, Escape cancels;
//   - ▲ and ▼ add or take 1 pt (the arrow keys too, in the field).
// It is never a number input: the mouse wheel doesn't change the size.

import { useRef, useState } from "react";
import { Popover } from "./Popover";

/** Common font sizes (any size from 1 to 400 pt can still be typed). */
export const FONT_SIZES = [8, 10, 12, 14, 16, 18, 24, 36, 48, 72] as const;

const MIN = 1;
const MAX = 400;

const clamp = (n: number) => Math.min(MAX, Math.max(MIN, Math.round(n * 10) / 10));
const show = (n: number) => String(n).replace(".", ",");

export function FontSizeField({
  value,
  onChange,
  disabled,
  variant = "panel",
}: {
  value: number;
  onChange: (size: number) => void;
  disabled?: boolean;
  /** "bar": the floating bar (h-7); "panel": the properties panel. */
  variant?: "bar" | "panel";
}) {
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);

  const apply = (n: number) => {
    if (!Number.isFinite(n)) return;
    const next = clamp(n);
    if (next !== value) onChange(next);
  };
  // Enter applies and the field goes away: the blur that may follow must not apply again
  const finished = useRef(false);
  const commit = (raw: string) => {
    if (finished.current) return;
    finished.current = true;
    setTyping(false);
    if (raw.trim()) apply(Number(raw.replace(",", ".")));
  };
  const startTyping = () => {
    finished.current = false;
    setTyping(true);
  };

  const bar = variant === "bar";
  const height = bar ? "h-7" : "h-[26px]";
  const chevron = "flex flex-1 items-center justify-center px-1 text-ink-500 hover:bg-ink-100 hover:text-ink-800 disabled:cursor-not-allowed disabled:opacity-30";

  return (
    <span
      ref={wrap}
      className={`flex shrink-0 items-stretch border border-ink-200 bg-white focus-within:border-brand-400 ${bar ? "rounded-md" : "rounded-lg"} ${height}`}
    >
      {typing ? (
        <input
          autoFocus
          type="text"
          inputMode="decimal"
          aria-label="Tamanho da fonte"
          defaultValue={show(value)}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit((e.target as HTMLInputElement).value);
            if (e.key === "Escape") {
              e.stopPropagation();
              finished.current = true;
              setTyping(false);
            }
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const input = e.target as HTMLInputElement;
              const base = Number(input.value.replace(",", "."));
              const next = clamp((Number.isFinite(base) ? base : value) + (e.key === "ArrowUp" ? 1 : -1));
              input.value = show(next);
              apply(next);
            }
          }}
          className={`min-w-0 bg-transparent px-1.5 text-xs tabular-nums outline-none ${bar ? "w-11" : "w-full"}`}
        />
      ) : (
        <button
          type="button"
          disabled={disabled}
          aria-haspopup="menu"
          aria-expanded={open}
          title={open ? "Clique de novo para digitar um tamanho" : "Tamanho da fonte"}
          onClick={() => {
            if (open) {
              setOpen(false);
              startTyping();
            } else setOpen(true);
          }}
          className={`min-w-0 px-1.5 text-left text-xs tabular-nums disabled:cursor-not-allowed disabled:text-ink-300 ${bar ? "w-11" : "flex-1"}`}
        >
          {show(value)}
          {!bar && <span className="ml-1 text-[10px] text-ink-400">pt</span>}
        </button>
      )}
      <span className="flex w-5 flex-col border-l border-ink-200">
        <button type="button" aria-label="Aumentar 1 pt" title="Aumentar 1 pt" disabled={disabled || value >= MAX} className={chevron} onClick={() => apply(value + 1)}>
          <svg aria-hidden viewBox="0 0 24 24" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={3}>
            <path strokeLinecap="round" strokeLinejoin="round" d="m6 15 6-6 6 6" />
          </svg>
        </button>
        <button type="button" aria-label="Diminuir 1 pt" title="Diminuir 1 pt" disabled={disabled || value <= MIN} className={`${chevron} border-t border-ink-200`} onClick={() => apply(value - 1)}>
          <svg aria-hidden viewBox="0 0 24 24" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={3}>
            <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </span>
      {open && (
        <Popover anchor={wrap} role="menu" label="Tamanhos comuns" onClose={() => setOpen(false)} className="max-h-72 w-20 p-1">
          {FONT_SIZES.map((size) => (
            <button
              key={size}
              type="button"
              role="menuitemradio"
              aria-checked={size === value}
              onClick={() => {
                setOpen(false);
                apply(size);
              }}
              className={`block w-full rounded-md px-2 py-1 text-left text-xs tabular-nums hover:bg-brand-50 ${size === value ? "font-semibold text-brand-700" : "text-ink-700"}`}
            >
              {size} pt
            </button>
          ))}
        </Popover>
      )}
    </span>
  );
}
