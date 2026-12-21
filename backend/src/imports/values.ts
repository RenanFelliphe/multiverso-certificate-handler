// imports/values.ts
// How a spreadsheet cell is read for the selection of who receives a
// certificate (docs/cursos-alunos-dashboards/design.md §12.1).
//
//   - number: comma or dot, "%", spaces. An .xlsx cell formatted as a
//     percentage (stored as 0.75) reads as 75;
//   - text: compared without accents, case or edge spaces (`key()` of
//     studentAttributes.ts); the rest of the text counts;
//   - empty: empty cell, only spaces, "-", "N/A", "#N/D";
//   - date: with or without time; comparisons use the day only. A text
//     date whose day/month order can't be told apart, or without a year,
//     can't be evaluated.
//
// Pure functions (no database), shared by the rule evaluator and the
// reading of the certificate fields.

import { key } from '../studentAttributes';

/**
 * A cell as read from the file. `raw` is what the person sees; `native`
 * is the typed value of an .xlsx cell (absent in CSV, where all is text).
 */
export interface Cell {
  raw: string;
  native?: number | Date | boolean;
  /** .xlsx number formatted as a percentage (0.75 shown as 75%). */
  percent?: boolean;
}

export const EMPTY_CELL: Cell = { raw: '' };

/** What counts as empty, as shown to the person. */
export const EMPTY_MARKERS = ['(vazia)', '(só espaços)', '-', '—', 'N/A', '#N/D', '#N/A'];
const EMPTY_TEXTS = new Set(['', '-', '—', '–', 'N/A', '#N/D', '#N/A']);

export function isEmpty(cell: Cell | undefined): boolean {
  if (!cell) return true;
  if (cell.native !== undefined) return false;
  return EMPTY_TEXTS.has(cell.raw.trim().toUpperCase());
}

/** Comparison key of a text: no accents, lowercase, single spaces. */
export function textKey(raw: string): string {
  return key(raw);
}

// ---------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------

export type Read<T> = { ok: true; value: T } | { ok: false; empty: boolean };

const fail = <T>(empty: boolean): Read<T> => ({ ok: false, empty });

/**
 * "8,5" · "8.5" · "75%" · "1.234,5" · " 7 " → number. When both separators
 * appear the last one is the decimal; a separator repeated is thousands.
 */
export function parseNumberText(text: string): number | null {
  let t = text.replace(/[\s ]/g, '');
  if (t.endsWith('%')) t = t.slice(0, -1);
  else if (t.startsWith('%')) t = t.slice(1);
  if (!/^[+-]?(\d[\d.,]*)$/.test(t) && !/^[+-]?[.,]\d+$/.test(t)) return null;
  const commas = (t.match(/,/g) ?? []).length;
  const dots = (t.match(/\./g) ?? []).length;
  if (commas > 0 && dots > 0) {
    const decimal = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.';
    const thousands = decimal === ',' ? '.' : ',';
    if ((t.match(new RegExp(`\\${decimal}`, 'g')) ?? []).length > 1) return null;
    t = t.split(thousands).join('').replace(decimal, '.');
  } else if (commas > 1) {
    t = t.split(',').join('');
  } else if (dots > 1) {
    t = t.split('.').join('');
  } else {
    t = t.replace(',', '.');
  }
  const value = Number(t);
  return Number.isFinite(value) ? value : null;
}

export function readNumber(cell: Cell | undefined): Read<number> {
  if (isEmpty(cell)) return fail(true);
  const c = cell as Cell;
  if (typeof c.native === 'number') {
    // Floating point noise: 0.7 * 100 = 70.00000000000001
    return { ok: true, value: c.percent ? Math.round(c.native * 100 * 1e9) / 1e9 : c.native };
  }
  if (c.native !== undefined) return fail(false);
  const value = parseNumberText(c.raw);
  return value === null ? fail(false) : { ok: true, value };
}

// ---------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------

/** Day/month order of text dates in a column. */
export type DateOrder = 'dmy' | 'mdy';

const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const SLASHED = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:,?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp][Mm])?)?$/;

function validDay(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** The day of an .xlsx date (exceljs gives the wall time as UTC). */
export function isoOfDate(date: Date): string {
  return validDay(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()) ?? '';
}

export type DateRead =
  | { ok: true; value: string }
  | { ok: false; empty: boolean; ambiguous?: boolean };

/**
 * A date (YYYY-MM-DD). Text "05/11/2026" is ambiguous unless the column
 * order is known (or day = month); "21/11/2026" is necessarily day/month.
 */
export function readDate(cell: Cell | undefined, order: DateOrder | null): DateRead {
  if (isEmpty(cell)) return { ok: false, empty: true };
  const c = cell as Cell;
  if (c.native instanceof Date) {
    const value = isoOfDate(c.native);
    return value ? { ok: true, value } : { ok: false, empty: false };
  }
  if (c.native !== undefined) return { ok: false, empty: false };
  const text = c.raw.trim();
  const iso = ISO.exec(text);
  if (iso) {
    const value = validDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return value ? { ok: true, value } : { ok: false, empty: false };
  }
  const m = SLASHED.exec(text);
  if (!m) return { ok: false, empty: false };
  const a = Number(m[1]);
  const b = Number(m[2]);
  let y = Number(m[3]);
  if (m[3].length === 2) y += 2000;
  let effective: DateOrder | null = order;
  if (a > 12 && b <= 12) effective = order === 'mdy' ? null : 'dmy';
  else if (b > 12 && a <= 12) effective = order === 'dmy' ? null : 'mdy';
  else if (a === b) effective = 'dmy';
  if (!effective) return { ok: false, empty: false, ambiguous: a <= 12 && b <= 12 };
  const value = effective === 'dmy' ? validDay(y, b, a) : validDay(y, a, b);
  return value ? { ok: true, value } : { ok: false, empty: false };
}

/**
 * Order of the text dates of a column: "dmy" when some date has a first
 * part > 12 (and none a second part > 12), "mdy" the other way round,
 * null when it can't be told (or the column mixes both).
 */
export function detectDateOrder(cells: (Cell | undefined)[]): DateOrder | null {
  let dmy = 0;
  let mdy = 0;
  for (const cell of cells) {
    if (!cell || cell.native !== undefined || isEmpty(cell)) continue;
    const m = SLASHED.exec(cell.raw.trim());
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12 && b <= 12) dmy += 1;
    else if (b > 12 && a <= 12) mdy += 1;
  }
  if (dmy > 0 && mdy === 0) return 'dmy';
  if (mdy > 0 && dmy === 0) return 'mdy';
  return null;
}

// ---------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------

export function formatNumber(value: number): string {
  return value.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
}

/** "2026-12-21" → "21/12/2026". */
export function formatIsoDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export type ColumnType = 'number' | 'date' | 'option' | 'text' | 'empty';

/**
 * Type of a column from its values: all numbers → number; all dates →
 * date; few distinct texts → option; otherwise text.
 */
export function detectColumnType(cells: (Cell | undefined)[], order: DateOrder | null): ColumnType {
  const filled = cells.filter((c): c is Cell => !isEmpty(c));
  if (filled.length === 0) return 'empty';
  if (filled.every((c) => readNumber(c).ok)) return 'number';
  if (filled.every((c) => {
    const d = readDate(c, order);
    return d.ok || (!d.ok && d.ambiguous);
  })) return 'date';
  const distinct = new Set(filled.map((c) => textKey(c.raw)));
  if (distinct.size <= 12 && (distinct.size <= Math.max(2, filled.length / 2))) return 'option';
  return 'text';
}

/** The value as the system reads it, when it differs from what is shown (else null). */
export function readValueLabel(cell: Cell | undefined, type: ColumnType, order: DateOrder | null): string | null {
  if (!cell) return null;
  if (isEmpty(cell)) return cell.raw.trim() === '' ? null : 'vazia';
  if (type === 'number') {
    const n = readNumber(cell);
    if (!n.ok) return 'ilegível';
    const label = formatNumber(n.value);
    return label === cell.raw.trim() ? null : label;
  }
  if (type === 'date') {
    const d = readDate(cell, order);
    if (!d.ok) return d.ambiguous ? 'data ambígua' : 'ilegível';
    const label = formatIsoDate(d.value);
    return label === cell.raw.trim() ? null : label;
  }
  return null;
}
