"use client";

// Charts of the dashboards (plan C9), drawn in plain HTML. They follow the
// project's data-viz rules: one hue per single-series chart (brand teal
// #2fa39a, validated: lightness, chroma and 3:1 contrast on white), thin
// marks with a 4px rounded data-end and a square baseline, a 2px surface
// gap between touching marks, the value at the tip, a tooltip on hover and
// on keyboard focus, "não informado" in a neutral gray (context, not a
// series), and a table view + CSV on every chart.
//
// The status bar uses the reference categorical slots yellow / blue / aqua
// (validated in that order; yellow and aqua sit below 3:1 on white, so the
// legend always carries the values and the table view exists).

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { downloadCsv, type Bucket, type DashboardFilters } from "@/lib/analysis";

export const SERIES = "#2fa39a";
export const MUTED = "#c2c5c0";
export const STATUS_COLORS = { pending: "#f2a600", inSigning: "#257de0", signed: "#00b894" } as const;

const nf = (n: number, digits = 1) => n.toLocaleString("pt-BR", { maximumFractionDigits: digits });

/** 1.284 · 12,9 mil · 4,2 mi */
export function compact(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${nf(n / 1_000_000)} mi`;
  if (Math.abs(n) >= 10_000) return `${nf(n / 1_000)} mil`;
  return nf(n);
}

export const percent = (r: number) => `${nf(r * 100, 0)}%`;

type Cell = string | number | null | undefined;

export interface CsvSpec {
  fileBase: string;
  headers: string[];
  rows: Cell[][];
}

/** Card of one chart: title, the chart or its table, and the CSV of its data. */
export function ChartCard({
  title,
  subtitle,
  csv,
  children,
  className = "",
}: {
  title: string;
  subtitle?: ReactNode;
  csv: CsvSpec;
  children: ReactNode;
  className?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const empty = csv.rows.length === 0;
  const small = "rounded-lg border border-ink-200 bg-white px-2.5 py-1 text-xs font-semibold text-ink-600 hover:bg-ink-50 disabled:opacity-40";
  return (
    <section className={`flex flex-col rounded-2xl border border-ink-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(35,36,38,0.04)] ${className}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-bold text-ink-900">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-ink-500">{subtitle}</p>}
        </div>
        <div className="flex shrink-0 gap-1.5">
          <button type="button" className={small} aria-pressed={asTable} disabled={empty} onClick={() => setAsTable((v) => !v)}>
            {asTable ? "Gráfico" : "Tabela"}
          </button>
          <button type="button" className={small} disabled={empty} onClick={() => downloadCsv(csv.fileBase, csv.headers, csv.rows)}>
            CSV
          </button>
        </div>
      </div>
      {empty ? (
        <p className="py-8 text-center text-sm text-ink-400">Sem dados no período e filtros escolhidos.</p>
      ) : asTable ? (
        <DataTable headers={csv.headers} rows={csv.rows} />
      ) : (
        children
      )}
    </section>
  );
}

export function DataTable({ headers, rows }: { headers: string[]; rows: Cell[][] }) {
  return (
    <div className="max-h-96 overflow-auto rounded-xl border border-ink-100">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-ink-50 text-xs text-ink-500">
          <tr>
            {headers.map((h, i) => (
              <th key={h} className={`px-3 py-2 font-semibold ${i > 0 ? "text-right" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-100">
          {rows.map((row, ri) => (
            <tr key={ri}>
              {row.map((cell, ci) => (
                <td key={ci} className={`px-3 py-1.5 ${ci > 0 ? "text-right tabular-nums" : "text-ink-800"}`}>
                  {typeof cell === "number" ? nf(cell) : (cell ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Tooltip({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span
      role="tooltip"
      className={`pointer-events-none absolute z-20 hidden rounded-lg bg-ink-900 px-2.5 py-1.5 text-xs whitespace-nowrap text-white shadow-lg group-hover:block group-focus-visible:block ${className}`}
    >
      {children}
    </span>
  );
}

export interface BarItem {
  key: string;
  label: string;
  value: number;
  /** Second line of the tooltip. */
  detail?: string;
  /** "Não informado" / "Outras": neutral gray. */
  muted?: boolean;
  href?: string;
}

/** Horizontal bars, largest first as given; value at the tip. */
export function BarList({ items, format = (v: number) => nf(v), max }: { items: BarItem[]; format?: (v: number) => string; max?: number }) {
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="space-y-0.5">
      {items.map((item) => {
        const width = top > 0 ? (item.value / top) * 100 : 0;
        const label = item.href ? (
          <Link href={item.href} className="hover:text-brand-700 hover:underline">
            {item.label}
          </Link>
        ) : (
          item.label
        );
        return (
          <li key={item.key} tabIndex={0} className="group relative grid grid-cols-[minmax(6rem,38%)_1fr] items-center gap-3 rounded-md py-1 outline-none focus-visible:ring-2 focus-visible:ring-brand-300">
            <span className={`truncate text-sm ${item.muted ? "text-ink-500 italic" : "text-ink-700"}`} title={item.label}>
              {label}
            </span>
            <span className="flex items-center gap-2">
              <span
                className="h-3.5 rounded-r"
                style={{ width: `${Math.max(width, item.value > 0 ? 0.8 : 0)}%`, background: item.muted ? MUTED : SERIES }}
              />
              <span className="shrink-0 text-xs font-semibold text-ink-700 tabular-nums">{format(item.value)}</span>
            </span>
            <Tooltip className="top-full left-[38%] mt-1">
              <span className="font-semibold">{item.label}</span>: {format(item.value)}
              {item.detail && <span className="block text-ink-300">{item.detail}</span>}
            </Tooltip>
          </li>
        );
      })}
    </ul>
  );
}

/** Clean axis maximum: 1, 2, 2.5, 5 × 10ⁿ. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * power >= value) return step * power;
  return 10 * power;
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "2026-03" → "mar/26" */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-");
  return `${MONTHS[Number(m) - 1]}/${y.slice(2)}`;
}

/** Every month from the first to the last (inclusive), YYYY-MM. */
export function monthRange(first: string, last: string): string[] {
  const out: string[] = [];
  let [y, m] = first.split("-").map(Number);
  const [ly, lm] = last.split("-").map(Number);
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (out.length > 240) break;
  }
  return out;
}

/** Columns over time (one series), with recessive gridlines and the peak labeled. */
export function ColumnChart({ items, valueLabel }: { items: { key: string; label: string; value: number }[]; valueLabel: string }) {
  const max = niceMax(Math.max(0, ...items.map((i) => i.value)));
  const ticks = [max, max / 2, 0];
  const peak = items.reduce((best, i) => (i.value > best ? i.value : best), 0);
  const peakIndex = items.findIndex((i) => i.value === peak && peak > 0);
  const labelEvery = Math.ceil(items.length / 12);
  return (
    <div className="flex gap-2">
      <div className="flex h-44 flex-col justify-between pb-5 text-right text-[11px] text-ink-400 tabular-nums">
        {ticks.map((t) => (
          <span key={t} className="-translate-y-1/2 leading-none first:translate-y-0 last:translate-y-0">
            {compact(t)}
          </span>
        ))}
      </div>
      <div className="relative flex-1">
        <div className="pointer-events-none absolute inset-x-0 top-0 bottom-5 flex flex-col justify-between" aria-hidden>
          {ticks.map((t) => (
            <span key={t} className="block h-px bg-ink-100" />
          ))}
        </div>
        <div className="relative flex h-44 items-stretch gap-0.5">
          {items.map((item, i) => (
            <div key={item.key} tabIndex={0} className="group relative flex min-w-0 flex-1 flex-col outline-none focus-visible:ring-2 focus-visible:ring-brand-300">
              <div className="relative flex flex-1 items-end justify-center pb-0">
                {i === peakIndex && (
                  <span
                    className="absolute text-[11px] font-semibold text-ink-700 tabular-nums"
                    style={{ bottom: `calc(${(item.value / max) * 100}% + 2px)` }}
                  >
                    {compact(item.value)}
                  </span>
                )}
                <span
                  className="block w-full max-w-6 rounded-t"
                  style={{ height: `${(item.value / max) * 100}%`, background: SERIES, minHeight: item.value > 0 ? 2 : 0 }}
                />
              </div>
              <span className="mt-1 h-4 truncate text-center text-[10px] text-ink-400">{i % labelEvery === 0 ? item.label : ""}</span>
              <Tooltip className="bottom-full left-1/2 mb-1 -translate-x-1/2">
                <span className="font-semibold">{item.label}</span>: {nf(item.value)} {valueLabel}
              </Tooltip>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** One stacked bar of the statuses, with a legend that carries the values. */
export function StatusBar({ byStatus }: { byStatus: { pending: number; inSigning: number; signed: number; canceled: number } }) {
  const parts = [
    { key: "signed", label: "Assinados", value: byStatus.signed, color: STATUS_COLORS.signed },
    { key: "inSigning", label: "Aguardando assinatura", value: byStatus.inSigning, color: STATUS_COLORS.inSigning },
    { key: "pending", label: "Pendentes", value: byStatus.pending, color: STATUS_COLORS.pending },
  ];
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <div>
      <div className="flex h-5 w-full gap-0.5 overflow-hidden rounded bg-ink-50">
        {total > 0 &&
          parts
            .filter((p) => p.value > 0)
            .map((p) => (
              <span
                key={p.key}
                tabIndex={0}
                className="group relative block h-full outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
                style={{ width: `${(p.value / total) * 100}%`, background: p.color }}
              >
                <Tooltip className="top-full left-0 mt-1">
                  {p.label}: {nf(p.value)} ({percent(p.value / total)})
                </Tooltip>
              </span>
            ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-2 text-ink-700">
            <span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} />
            {p.label}
            <span className="font-semibold tabular-nums">{nf(p.value)}</span>
            {total > 0 && <span className="text-xs text-ink-400">{percent(p.value / total)}</span>}
          </li>
        ))}
        <li className="flex items-center gap-2 text-ink-500">
          <span aria-hidden className="h-2.5 w-2.5 rounded-sm border border-ink-300" />
          Cancelados (fora do total)
          <span className="font-semibold tabular-nums">{nf(byStatus.canceled)}</span>
        </li>
      </ul>
    </div>
  );
}

/** Progress toward a goal: a thin meter + "done / goal". */
export function GoalMeter({ done, goal }: { done: number; goal: number }) {
  const ratio = goal > 0 ? done / goal : 0;
  return (
    <div className="min-w-32">
      <div className="flex justify-between text-xs tabular-nums">
        <span className="font-semibold text-ink-800">
          {nf(done)} / {nf(goal)}
        </span>
        <span className="text-ink-500">{percent(ratio)}</span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-ink-100" aria-hidden>
        <div className="h-full rounded-full" style={{ width: `${Math.min(1, ratio) * 100}%`, background: SERIES }} />
      </div>
    </div>
  );
}

/** Stat tile: label, value, optional note. */
export function Tile({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="rounded-xl border border-ink-200 bg-white px-4 py-3">
      <p className="text-[11px] font-semibold tracking-wider text-ink-500 uppercase">{label}</p>
      <p className="mt-0.5 text-2xl font-bold text-ink-900 tabular-nums">{value}</p>
      {note && <p className="mt-0.5 text-xs text-ink-500">{note}</p>}
    </div>
  );
}

export const NOT_INFORMED = "Não informado";

/** Buckets → bars; null key = "não informado" and "other" = "Outras" (gray). */
export function bucketBars(rows: Bucket[], label: (b: Bucket) => string, value: (b: Bucket) => number = (b) => b.count): BarItem[] {
  return rows.map((b) => ({
    key: b.key ?? "none",
    label: b.key === null ? NOT_INFORMED : label(b),
    value: value(b),
    muted: b.key === null || b.key === "other",
  }));
}

/**
 * Months of a chart over time: the filter period (both ends, up to 3 years)
 * widened to the months with data; otherwise the months with data, gaps filled.
 */
export function monthsOf(filters: DashboardFilters, months: string[]): string[] {
  const candidates = [filters.from?.slice(0, 7), months[0]].filter((m): m is string => !!m).sort();
  const ends = [filters.to?.slice(0, 7), months[months.length - 1]].filter((m): m is string => !!m).sort();
  if (candidates.length === 0 || ends.length === 0) return months;
  const range = monthRange(candidates[0], ends[ends.length - 1]);
  if (range.length <= 36) return range;
  return months.length ? monthRange(months[0], months[months.length - 1]) : [];
}
