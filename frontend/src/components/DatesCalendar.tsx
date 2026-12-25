"use client";

// The dates of an edition on a calendar (docs/templates/design.md §9.1):
//   - Dias: each click marks or unmarks a day;
//   - Intervalo: a click sets the start, the next one the end (a third
//     click starts again).
// Below it, the phrase the variable {edicao_data} prints.

import { useState } from "react";
import { courseDatesText, type CourseDates, type DateParts } from "@certificados/template-engine";

export type DateMode = "interval" | "days";

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WEEKDAYS = ["D", "S", "T", "Q", "Q", "S", "S"];

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const partsOf = (iso: string): DateParts => iso.split("-").map(Number) as DateParts;

/** What the variable prints for these dates (null while incomplete). */
export function datesPhrase(mode: DateMode, days: string[], startsOn: string, endsOn: string): string | null {
  const dates: CourseDates | null =
    mode === "days" ? (days.length ? { mode, days: days.map(partsOf) } : null) : startsOn && endsOn ? { mode, start: partsOf(startsOn), end: partsOf(endsOn) } : null;
  return dates && courseDatesText(dates, "long");
}

export function DatesCalendar({
  mode,
  days,
  startsOn,
  endsOn,
  onDays,
  onInterval,
}: {
  mode: DateMode;
  /** yyyy-mm-dd, sorted (mode "days"). */
  days: string[];
  startsOn: string;
  endsOn: string;
  onDays: (days: string[]) => void;
  onInterval: (startsOn: string, endsOn: string) => void;
}) {
  const first = (mode === "days" ? days[0] : startsOn) || new Date().toISOString().slice(0, 10);
  const [view, setView] = useState(() => {
    const [y, m] = partsOf(first);
    return { y, m };
  });
  const move = (delta: number) =>
    setView(({ y, m }) => {
      const index = y * 12 + (m - 1) + delta;
      return { y: Math.floor(index / 12), m: (index % 12) + 1 };
    });

  const marked = new Set(days);
  const pick = (iso: string) => {
    if (mode === "days") {
      const next = marked.has(iso) ? days.filter((d) => d !== iso) : [...days, iso].sort();
      onDays(next);
      return;
    }
    // start, then end; a click before the start, or a third click, starts again
    if (!startsOn || endsOn || iso < startsOn) onInterval(iso, "");
    else onInterval(startsOn, iso);
  };
  const state = (iso: string): "on" | "edge" | "between" | "off" => {
    if (mode === "days") return marked.has(iso) ? "on" : "off";
    if (iso === startsOn || iso === endsOn) return "edge";
    if (startsOn && endsOn && iso > startsOn && iso < endsOn) return "between";
    return "off";
  };

  const offset = new Date(Date.UTC(view.y, view.m - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(view.y, view.m, 0)).getUTCDate();
  const cells: (number | null)[] = [...Array(offset).fill(null), ...Array.from({ length }, (_, i) => i + 1)];

  const navButton = "flex h-7 w-7 items-center justify-center rounded-md text-ink-600 hover:bg-ink-100";
  return (
    <div className="w-full max-w-xs rounded-xl border border-ink-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between">
        <button type="button" className={navButton} onClick={() => move(-1)} aria-label="Mês anterior">
          ‹
        </button>
        <span className="text-sm font-semibold text-ink-800 capitalize">
          {MONTHS[view.m - 1]} {view.y}
        </span>
        <button type="button" className={navButton} onClick={() => move(1)} aria-label="Próximo mês">
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {WEEKDAYS.map((w, i) => (
          <span key={i} className="pb-1 text-[10px] font-semibold text-ink-400">
            {w}
          </span>
        ))}
        {cells.map((d, i) => {
          if (d === null) return <span key={`e${i}`} />;
          const iso = isoOf(view.y, view.m, d);
          const s = state(iso);
          const look =
            s === "on" || s === "edge" ? "bg-brand-600 font-semibold text-white" : s === "between" ? "bg-brand-100 text-brand-800" : "text-ink-700 hover:bg-ink-100";
          return (
            <button
              key={iso}
              type="button"
              aria-pressed={s !== "off"}
              aria-label={`${d} de ${MONTHS[view.m - 1]} de ${view.y}`}
              onClick={() => pick(iso)}
              className={`h-8 rounded-md text-xs tabular-nums transition-colors ${look}`}
            >
              {d}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-ink-500">
        {mode === "days"
          ? `${days.length} dia(s) marcado(s). Clique para marcar ou desmarcar.`
          : !startsOn
            ? "Clique no primeiro dia."
            : !endsOn
              ? "Agora clique no último dia (o mesmo, para um dia só)."
              : "Clique de novo para escolher outro intervalo."}
      </p>
    </div>
  );
}
