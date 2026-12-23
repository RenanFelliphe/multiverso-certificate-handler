// table.ts
// Table layout: column widths, minimum row heights that grow with the
// content, merged cells (rowSpan/colSpan), padding, per-cell fill and
// borders (a side left out uses the table's default border; null = none).
//
// Coordinates local to the table (origin top-left, y down).

import type { LineOp, RectOp, TextOp } from './drawList';
import { IDENTITY, clean } from './geometry';
import type { Stroke, TableCell, TableElement, TextContent } from './schema';
import { layoutText, type TextBoxOptions, type TextContext, type TextIssue } from './text';

/** A cell wraps by word; a word wider than the column breaks by character (the row only grows in height). */
const CELL: TextBoxOptions = { box: 'fixed', wrap: 'word', breakLongWords: true };

export interface TableLayout {
  ops: (TextOp | LineOp | RectOp)[];
  issues: TextIssue[];
  columnX: number[];
  rowY: number[];
  rowHeights: number[];
  /** Real height (rows that grew included). */
  height: number;
}

const NO_WRAP_LIMIT = 1e9;

function emptyContent(table: TableElement): TextContent {
  return {
    style: table.style,
    paragraphs: [{ runs: [], align: 'left', indentFirstLine: 0, indentLeft: 0, lineHeight: 1.2, spaceAfter: 0 }],
    verticalAlign: 'top',
  };
}

/** Every cell of the grid: the declared ones plus an empty one where nothing covers a position. */
function allCells(table: TableElement): TableCell[] {
  const covered = new Set<string>();
  for (const cell of table.cells) {
    for (let r = cell.row; r < cell.row + cell.rowSpan; r++) {
      for (let c = cell.col; c < cell.col + cell.colSpan; c++) covered.add(`${r}:${c}`);
    }
  }
  const cells = [...table.cells];
  for (let r = 0; r < table.rows.length; r++) {
    for (let c = 0; c < table.columns.length; c++) {
      if (!covered.has(`${r}:${c}`)) cells.push({ row: r, col: c, rowSpan: 1, colSpan: 1 });
    }
  }
  return cells.sort((a, b) => a.row - b.row || a.col - b.col);
}

const offsets = (sizes: number[]) => sizes.reduce<number[]>((acc, s, i) => [...acc, acc[i] + s], [0]);

export function layoutTable(table: TableElement, ctx: TextContext): TableLayout {
  const cells = allCells(table);
  const columnX = offsets(table.columns);
  const widthOf = (cell: TableCell) => columnX[cell.col + cell.colSpan] - columnX[cell.col];
  const paddingOf = (cell: TableCell) => cell.padding ?? table.padding;
  const contentOf = (cell: TableCell) => cell.content ?? emptyContent(table);
  const issues: TextIssue[] = [];

  // Height each cell needs.
  const needs = cells.map((cell) => {
    const pad = paddingOf(cell);
    const laid = layoutText(contentOf(cell), Math.max(0, widthOf(cell) - 2 * pad), NO_WRAP_LIMIT, CELL, ctx);
    return laid.height + 2 * pad;
  });

  const rowHeights = [...table.rows];
  cells.forEach((cell, i) => {
    if (cell.rowSpan === 1) rowHeights[cell.row] = Math.max(rowHeights[cell.row], needs[i]);
  });
  cells.forEach((cell, i) => {
    if (cell.rowSpan === 1) return;
    const last = cell.row + cell.rowSpan - 1;
    let sum = 0;
    for (let r = cell.row; r <= last; r++) sum += rowHeights[r];
    if (needs[i] > sum) rowHeights[last] += needs[i] - sum;
  });
  const rowY = offsets(rowHeights);

  const fills: RectOp[] = [];
  const texts: (TextOp | LineOp)[] = [];
  const borders: LineOp[] = [];
  const drawnEdges = new Set<string>();
  const base = { elementId: '', matrix: IDENTITY, opacity: 1 };

  const edge = (x1: number, y1: number, x2: number, y2: number, stroke: Stroke | null | undefined) => {
    if (!stroke) return;
    const key = [x1, y1, x2, y2].map(clean).join(',') + JSON.stringify(stroke);
    if (drawnEdges.has(key)) return;
    drawnEdges.add(key);
    borders.push({ ...base, kind: 'line', x1: clean(x1), y1: clean(y1), x2: clean(x2), y2: clean(y2), stroke });
  };

  for (const cell of cells) {
    const x = columnX[cell.col];
    const y = rowY[cell.row];
    const w = widthOf(cell);
    const h = rowY[cell.row + cell.rowSpan] - y;
    const pad = paddingOf(cell);

    if (cell.fill) fills.push({ ...base, kind: 'rect', x: clean(x), y: clean(y), width: clean(w), height: clean(h), fill: cell.fill, stroke: null });

    const laid = layoutText(contentOf(cell), Math.max(0, w - 2 * pad), Math.max(0, h - 2 * pad), CELL, ctx);
    for (const issue of laid.issues) if (issue.code !== 'overflow' && !issues.some((i) => i.message === issue.message)) issues.push(issue);
    for (const op of laid.ops) {
      if (op.kind === 'text') texts.push({ ...op, x: clean(op.x + x + pad), y: clean(op.y + y + pad) });
      else texts.push({ ...op, x1: clean(op.x1 + x + pad), x2: clean(op.x2 + x + pad), y1: clean(op.y1 + y + pad), y2: clean(op.y2 + y + pad) });
    }

    const side = (name: 'top' | 'right' | 'bottom' | 'left') => {
      const own = cell.borders?.[name];
      return own === undefined ? table.border : own;
    };
    edge(x, y, x + w, y, side('top'));
    edge(x + w, y, x + w, y + h, side('right'));
    edge(x, y + h, x + w, y + h, side('bottom'));
    edge(x, y, x, y + h, side('left'));
  }

  return {
    ops: [...fills, ...texts, ...borders],
    issues,
    columnX: columnX.map(clean),
    rowY: rowY.map(clean),
    rowHeights: rowHeights.map(clean),
    height: clean(rowY[rowY.length - 1]),
  };
}
