// imports/sheet.ts
// Reads an uploaded spreadsheet — CSV or .xlsx — into a grid of cells,
// and turns the grid into a table: header row (detected or chosen),
// unique column names, data rows without the fully empty ones
// (docs/cursos-alunos-dashboards/design.md §9.6 and §12.1).
//
// .xlsx: first sheet unless another is chosen; real Excel dates are read
// as dates and percentages as percentages (0.75 → 75).

import ExcelJS from 'exceljs';
import { UserError } from '../errors';
import { formatNumber, isEmpty, isoOfDate, type Cell } from './values';

export type SheetFormat = 'csv' | 'xlsx';

export interface Grid {
  format: SheetFormat;
  /** Sheet names (.xlsx); empty for CSV. */
  sheets: string[];
  sheet: string | null;
  /** All rows of the file, line 1 first. */
  rows: Cell[][];
}

/** Limits that keep one request reasonable. */
export const MAX_ROWS = 5000;
export const MAX_COLUMNS = 200;

// ---------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------

/**
 * Excel on Windows often saves "CSV" as Windows-1252: when the bytes
 * aren't valid UTF-8, fall back to latin1.
 */
function decode(buffer: Buffer): string {
  const utf8 = buffer.toString('utf8');
  return (utf8.includes('�') ? buffer.toString('latin1') : utf8).replace(/^﻿/, '');
}

function detectSeparator(text: string): string {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== '') ?? '';
  let best = ',';
  let max = -1;
  for (const candidate of [',', ';', '\t', '|']) {
    const count = firstLine.split(candidate).length - 1;
    if (count > max) {
      max = count;
      best = candidate;
    }
  }
  return best;
}

/** RFC 4180: quoted fields may hold separators, quotes ("") and line breaks. */
export function parseCsv(text: string, separator = detectSeparator(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        field += ch;
      }
      i += 1;
      continue;
    }
    if (ch === '"' && field.trim() === '') {
      quoted = true;
      field = '';
    } else if (ch === separator) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
    } else {
      field += ch;
    }
    i += 1;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------
// .xlsx
// ---------------------------------------------------------------------

function two(n: number): string {
  return String(n).padStart(2, '0');
}

function dateLabel(date: Date): string {
  const [y, m, d] = isoOfDate(date).split('-');
  const time = date.getUTCHours() || date.getUTCMinutes() ? ` ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}` : '';
  return `${d}/${m}/${y}${time}`;
}

/** An exceljs cell value → Cell. */
function xlsxCell(value: ExcelJS.CellValue, numFmt: string | undefined): Cell {
  if (value === null || value === undefined) return { raw: '' };
  if (value instanceof Date) return { raw: dateLabel(value), native: value };
  if (typeof value === 'number') {
    const percent = typeof numFmt === 'string' && numFmt.includes('%');
    return percent
      ? { raw: `${formatNumber(Math.round(value * 100 * 1e6) / 1e6)}%`, native: value, percent: true }
      : { raw: formatNumber(value), native: value };
  }
  if (typeof value === 'boolean') return { raw: value ? 'VERDADEIRO' : 'FALSO', native: value };
  if (typeof value === 'string') return { raw: value };
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) return { raw: value.richText.map((r) => r.text).join('') };
    if ('error' in value) return { raw: String(value.error) };
    if ('formula' in value || 'sharedFormula' in value) {
      return xlsxCell((value as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue, numFmt);
    }
    if ('text' in value) {
      const text = (value as ExcelJS.CellHyperlinkValue).text as unknown;
      return typeof text === 'string' ? { raw: text } : xlsxCell(text as ExcelJS.CellValue, numFmt);
    }
  }
  return { raw: String(value) };
}

async function readXlsx(buffer: Buffer, sheetName?: string | null): Promise<Grid> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new UserError('não foi possível ler o arquivo .xlsx (ele está corrompido ou protegido por senha?)', 422, 'invalid_file');
  }
  const sheets = workbook.worksheets.filter((ws) => ws.state !== 'veryHidden').map((ws) => ws.name);
  if (sheets.length === 0) throw new UserError('a planilha não tem abas', 422, 'invalid_file');
  const name = sheetName && sheets.includes(sheetName) ? sheetName : sheets[0];
  const ws = workbook.getWorksheet(name)!;
  const rows: Cell[][] = [];
  const columnCount = Math.min(ws.columnCount, MAX_COLUMNS);
  const rowCount = ws.rowCount;
  if (rowCount > MAX_ROWS + 50) throw new UserError(`a planilha tem mais de ${MAX_ROWS} linhas`, 422, 'too_large');
  for (let r = 1; r <= rowCount; r += 1) {
    const row = ws.getRow(r);
    const cells: Cell[] = [];
    for (let c = 1; c <= columnCount; c += 1) {
      const cell = row.getCell(c);
      cells.push(xlsxCell(cell.value, cell.numFmt));
    }
    rows.push(cells);
  }
  return { format: 'xlsx', sheets, sheet: name, rows };
}

// ---------------------------------------------------------------------

export function isXlsx(buffer: Buffer, fileName: string): boolean {
  // .xlsx is a zip: "PK\x03\x04"
  return /\.xlsx$/i.test(fileName) || (buffer.length > 4 && buffer.readUInt32LE(0) === 0x04034b50);
}

export async function readGrid(buffer: Buffer, fileName: string, sheetName?: string | null): Promise<Grid> {
  if (/\.xls$/i.test(fileName) || (buffer.length > 8 && buffer.readUInt32LE(0) === 0xe011cfd0)) {
    throw new UserError('arquivo .xls (Excel antigo) não é aceito — salve como .xlsx ou CSV', 422, 'invalid_file');
  }
  if (isXlsx(buffer, fileName)) return readXlsx(buffer, sheetName);
  const rows = parseCsv(decode(buffer));
  if (rows.length > MAX_ROWS + 50) throw new UserError(`a planilha tem mais de ${MAX_ROWS} linhas`, 422, 'too_large');
  return { format: 'csv', sheets: [], sheet: null, rows: rows.map((r) => r.slice(0, MAX_COLUMNS).map((raw) => ({ raw }))) };
}

// ---------------------------------------------------------------------
// Table
// ---------------------------------------------------------------------

export interface DataRow {
  /** Line in the file (1 = first). */
  line: number;
  cells: Cell[];
}

export interface Table {
  headerRow: number;
  headerRowDetected: number;
  columns: string[];
  rows: DataRow[];
  /** Fully empty rows after the header, skipped. */
  emptyRows: number;
}

function filledCount(row: Cell[]): number {
  return row.filter((c) => !isEmpty(c)).length;
}

/**
 * Header row: the first line (among the first 30) with at least two
 * distinct texts that aren't numbers or dates; line 1 if none.
 */
export function detectHeaderRow(rows: Cell[][]): number {
  for (let i = 0; i < Math.min(rows.length, 30); i += 1) {
    const texts = new Set(
      rows[i]
        .filter((c) => !isEmpty(c) && c.native === undefined && !/^[\d\s.,%/:-]+$/.test(c.raw))
        .map((c) => c.raw.trim().toLowerCase())
    );
    if (texts.size >= 2) return i + 1;
  }
  return 1;
}

function columnLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function buildTable(grid: Grid, headerRow?: number | null): Table {
  const detected = detectHeaderRow(grid.rows);
  const h = headerRow && headerRow >= 1 && headerRow <= grid.rows.length ? headerRow : detected;
  const header = grid.rows[h - 1] ?? [];
  const body = grid.rows.slice(h);
  // Trailing columns that are empty everywhere are dropped.
  let width = 0;
  for (const row of [header, ...body]) {
    for (let c = row.length - 1; c >= width; c -= 1) {
      if (!isEmpty(row[c])) {
        width = c + 1;
        break;
      }
    }
  }
  const seen = new Map<string, number>();
  const columns: string[] = [];
  for (let c = 0; c < width; c += 1) {
    let name = (header[c]?.raw ?? '').trim().replace(/\s+/g, ' ') || `Coluna ${columnLetter(c)}`;
    const k = name.toLowerCase();
    const count = (seen.get(k) ?? 0) + 1;
    seen.set(k, count);
    if (count > 1) name = `${name} (${count})`;
    columns.push(name);
  }
  const rows: DataRow[] = [];
  let emptyRows = 0;
  body.forEach((cells, i) => {
    if (filledCount(cells) === 0) {
      emptyRows += 1;
      return;
    }
    const padded = Array.from({ length: width }, (_, c) => cells[c] ?? { raw: '' });
    rows.push({ line: h + i + 1, cells: padded });
  });
  if (rows.length > MAX_ROWS) throw new UserError(`a planilha tem mais de ${MAX_ROWS} linhas de dados`, 422, 'too_large');
  return { headerRow: h, headerRowDetected: detected, columns, rows, emptyRows };
}
