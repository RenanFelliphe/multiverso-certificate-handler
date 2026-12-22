// editing.ts
// Pure document operations used by the template editor (M9, T5–T8):
// locating elements in the tree, their boxes on the page, moving and
// resizing (rotation and groups included), grouping/ungrouping without
// visual change, reordering, alignment and distribution (design §8),
// table editing (rows, columns, merged cells — T7), copying with new ids
// and renaming variables.
//
// Everything returns new objects (the editor keeps the old ones for undo).
// Coordinates: points, page space with the origin at the top-left, y down.
// Groups never scale: their matrices are rotations and translations only.

import { apply, boundingBox, clean, elementMatrix, IDENTITY, multiply, type Matrix, type Rect } from './geometry';
import type { Element, GroupElement, LineElement, Page, TableCell, TableElement, TemplateDocument, TextContent } from './schema';
import { pageDimensions } from './schema';
import { compositionReferences } from './variables';

// ---------------------------------------------------------------------
// Tree
// ---------------------------------------------------------------------

export interface ElementLocation {
  element: Element;
  /** The array that holds the element (page.elements or a group's children). */
  siblings: Element[];
  index: number;
  /** Groups from the outermost to the direct parent. */
  parents: GroupElement[];
}

const lastOf = <T>(list: T[]): T | undefined => list[list.length - 1];

export function locate(elements: Element[], id: string, parents: GroupElement[] = []): ElementLocation | null {
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el.id === id) return { element: el, siblings: elements, index: i, parents };
    if (el.type === 'group') {
      const found = locate(el.children, id, [...parents, el]);
      if (found) return found;
    }
  }
  return null;
}

/** Id of the direct parent group (null = the page). */
export function parentId(page: Page, id: string): string | null | undefined {
  const found = locate(page.elements, id);
  if (!found) return undefined;
  return found.parents.length ? found.parents[found.parents.length - 1].id : null;
}

/** Matrix from the parents' local space (where x/y of the element live) to the page. */
export function parentMatrix(parents: GroupElement[]): Matrix {
  return parents.reduce<Matrix>((m, g) => elementMatrix(m, g), IDENTITY);
}

/** Matrix of the element itself (local → page). */
export function worldMatrix(page: Page, id: string): Matrix | null {
  const found = locate(page.elements, id);
  return found ? elementMatrix(parentMatrix(found.parents), found.element) : null;
}

/** Rotation of the parents plus the element's, in degrees. */
function totalRotation(parents: GroupElement[], el?: Element): number {
  return parents.reduce((sum, g) => sum + g.rotation, 0) + (el?.rotation ?? 0);
}

/** Applies `fn` to every element (depth first); `null` removes it. */
export function mapElements(elements: Element[], fn: (el: Element) => Element | null): Element[] {
  const out: Element[] = [];
  for (const el of elements) {
    const mapped = fn(el);
    if (!mapped) continue;
    out.push(mapped.type === 'group' ? { ...mapped, children: mapElements(mapped.children, fn) } : mapped);
  }
  return out;
}

/** Replaces the elements whose id is in `ids` with `fn(el)`. */
export function updateElements(page: Page, ids: Iterable<string>, fn: (el: Element) => Element): Page {
  const set = new Set(ids);
  return { ...page, elements: mapElements(page.elements, (el) => (set.has(el.id) ? fn(el) : el)) };
}

export function removeElements(page: Page, ids: Iterable<string>): Page {
  const set = new Set(ids);
  return { ...page, elements: mapElements(page.elements, (el) => (set.has(el.id) ? null : el)) };
}

/** Every id of the subtree (the element and, for groups, its descendants). */
export function subtreeIds(el: Element): string[] {
  return el.type === 'group' ? [el.id, ...el.children.flatMap(subtreeIds)] : [el.id];
}

/** Every element id used in the document. */
export function documentIds(doc: TemplateDocument): Set<string> {
  const ids = new Set<string>();
  for (const page of doc.pages) for (const el of page.elements) subtreeIds(el).forEach((id) => ids.add(id));
  return ids;
}

/** Deep copy with fresh ids (paste, duplicate). */
export function cloneWithNewIds(el: Element, makeId: () => string): Element {
  const copy = { ...el, id: makeId() } as Element;
  if (copy.type === 'group') copy.children = copy.children.map((child) => cloneWithNewIds(child, makeId));
  return copy;
}

/** Replaces the children of the group `groupId` (or the page when null). */
function withSiblings(page: Page, groupId: string | null, fn: (siblings: Element[]) => Element[]): Page {
  if (groupId === null) return { ...page, elements: fn(page.elements) };
  return {
    ...page,
    elements: mapElements(page.elements, (el) => (el.id === groupId && el.type === 'group' ? { ...el, children: fn(el.children) } : el)),
  };
}

// ---------------------------------------------------------------------
// Boxes
// ---------------------------------------------------------------------

/** Axis-aligned box on the page of an element (its rotation and the groups' included). */
export function pageBounds(page: Page, id: string): Rect | null {
  const m = worldMatrix(page, id);
  const found = m && locate(page.elements, id);
  if (!m || !found) return null;
  return boundingBox(m, { x: 0, y: 0, width: found.element.width, height: found.element.height });
}

export function unionRects(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x: clean(x), y: clean(y), width: clean(right - x), height: clean(bottom - y) };
}

/** A page-space vector in the local space of `parents` (inverse of the linear part). */
function toLocalVector(parents: GroupElement[], dx: number, dy: number): [number, number] {
  const [a, b, c, d] = parentMatrix(parents);
  const det = a * d - b * c || 1;
  return [(d * dx - c * dy) / det, (-b * dx + a * dy) / det];
}

/**
 * Moves elements by (dx, dy) on the page. Locked elements (or inside a
 * locked group) stay; returns how many were ignored.
 */
export function moveElements(page: Page, ids: string[], dx: number, dy: number): { page: Page; ignored: number } {
  let ignored = 0;
  let result = page;
  for (const id of ids) {
    const found = locate(result.elements, id);
    if (!found) continue;
    if (found.element.locked || found.parents.some((g) => g.locked)) {
      ignored += 1;
      continue;
    }
    const [lx, ly] = toLocalVector(found.parents, dx, dy);
    result = updateElements(result, [id], (el) => ({ ...el, x: clean(el.x + lx), y: clean(el.y + ly) }));
  }
  return { page: result, ignored };
}

export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

const HANDLE_SIGNS: Record<ResizeHandle, [number, number]> = {
  n: [0, -1],
  s: [0, 1],
  e: [1, 0],
  w: [-1, 0],
  ne: [1, -1],
  nw: [-1, -1],
  se: [1, 1],
  sw: [-1, 1],
};

/**
 * New box after dragging a resize handle by (du, dv) — the drag measured
 * in the element's own (rotated) axes. The opposite side or corner stays
 * where it was on the page. `keepAspect` (corners) keeps the proportion.
 */
export function resizeBox(box: Box, handle: ResizeHandle, du: number, dv: number, keepAspect: boolean, min = 1): Box {
  const [sx, sy] = HANDLE_SIGNS[handle];
  let width = sx === 0 ? box.width : Math.max(min, box.width + sx * du);
  let height = sy === 0 ? box.height : Math.max(min, box.height + sy * dv);
  if (keepAspect && sx !== 0 && sy !== 0 && box.width > 0 && box.height > 0) {
    const scale = Math.max(width / box.width, height / box.height);
    width = Math.max(min, box.width * scale);
    height = Math.max(min, box.height * scale);
  }
  // anchor (opposite of the handle) fixed: the center moves by R · ((w − w')·ax/2, (h − h')·ay/2)
  const ax = -sx;
  const ay = -sy;
  const ux = ((box.width - width) * ax) / 2;
  const uy = ((box.height - height) * ay) / 2;
  const r = (box.rotation * Math.PI) / 180;
  const cx = box.x + box.width / 2 + ux * Math.cos(r) - uy * Math.sin(r);
  const cy = box.y + box.height / 2 + ux * Math.sin(r) + uy * Math.cos(r);
  return { x: clean(cx - width / 2), y: clean(cy - height / 2), width: clean(width), height: clean(height), rotation: box.rotation };
}

/** Applies a new box to an element: lines scale their points, tables their columns and rows. */
export function applyBox(el: Element, box: Box): Element {
  const next = { ...el, x: box.x, y: box.y, width: box.width, height: box.height, rotation: box.rotation } as Element;
  if (next.type === 'line') {
    const sx = el.width > 0 ? box.width / el.width : 1;
    const sy = el.height > 0 ? box.height / el.height : 1;
    const line = el as LineElement;
    return { ...next, from: { x: clean(line.from.x * sx), y: clean(line.from.y * sy) }, to: { x: clean(line.to.x * sx), y: clean(line.to.y * sy) } } as Element;
  }
  if (next.type === 'table') {
    const table = el as TableElement;
    const sx = el.width > 0 ? box.width / el.width : 1;
    const sy = el.height > 0 ? box.height / el.height : 1;
    return syncTableBox({ ...(next as TableElement), columns: table.columns.map((w) => Math.max(1, clean(w * sx))), rows: table.rows.map((h) => Math.max(1, clean(h * sy))) });
  }
  return next;
}

/**
 * A line with one end moved to `point` (page space): the box becomes the
 * box of the two points, without rotation, in the line's parent space.
 */
export function moveLineEnd(page: Page, id: string, end: 'from' | 'to', point: [number, number]): Page {
  const found = locate(page.elements, id);
  if (!found || found.element.type !== 'line') return page;
  const line = found.element;
  const own = elementMatrix(IDENTITY, line);
  const from = apply(own, line.from.x, line.from.y);
  const to = apply(own, line.to.x, line.to.y);
  // the point in the parent's space
  const pm = parentMatrix(found.parents);
  const [lx, ly] = toLocalVector(found.parents, point[0] - pm[4], point[1] - pm[5]);
  if (end === 'from') {
    from[0] = lx;
    from[1] = ly;
  } else {
    to[0] = lx;
    to[1] = ly;
  }
  const x = Math.min(from[0], to[0]);
  const y = Math.min(from[1], to[1]);
  return updateElements(page, [id], (el) => ({
    ...(el as LineElement),
    x: clean(x),
    y: clean(y),
    width: clean(Math.abs(from[0] - to[0])),
    height: clean(Math.abs(from[1] - to[1])),
    rotation: 0,
    from: { x: clean(from[0] - x), y: clean(from[1] - y) },
    to: { x: clean(to[0] - x), y: clean(to[1] - y) },
  }));
}

// ---------------------------------------------------------------------
// Moving between parents, grouping
// ---------------------------------------------------------------------

/**
 * The element re-expressed in the space of `to` (other parents) so it
 * stays exactly where it is on the page: same center, same total rotation.
 */
export function reparent(el: Element, from: GroupElement[], to: GroupElement[]): Element {
  const center = apply(parentMatrix(from), el.x + el.width / 2, el.y + el.height / 2);
  const target = parentMatrix(to);
  const [lx, ly] = toLocalVector(to, center[0] - target[4], center[1] - target[5]);
  const rotation = normalizeAngle(totalRotation(from, el) - totalRotation(to));
  return { ...el, x: clean(lx - el.width / 2), y: clean(ly - el.height / 2), rotation };
}

export function normalizeAngle(deg: number): number {
  const r = clean(((deg % 360) + 540) % 360 - 180);
  return r === -180 ? 180 : r;
}

/**
 * Groups sibling elements (same parent). The group takes the place of the
 * topmost one, its box encloses them, it has no rotation and the children
 * keep their position on the page. null when the ids aren't siblings.
 */
export function groupElements(page: Page, ids: string[], groupId: string, name = 'Grupo'): Page | null {
  if (ids.length < 2) return null;
  const locations = ids.map((id) => locate(page.elements, id));
  if (locations.some((l) => !l)) return null;
  const parent = lastOf(locations[0]!.parents)?.id ?? null;
  if (locations.some((l) => (lastOf(l!.parents)?.id ?? null) !== parent)) return null;

  const siblings = locations[0]!.siblings;
  const picked = new Set(ids);
  const members = siblings.filter((el) => picked.has(el.id));
  const box = unionRects(members.map((el) => boundingBox(elementMatrix(IDENTITY, el), { x: 0, y: 0, width: el.width, height: el.height })))!;
  const group: GroupElement = {
    id: groupId,
    type: 'group',
    name,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    rotation: 0,
    opacity: 1,
    hidden: false,
    locked: false,
    children: members.map((el) => ({ ...el, x: clean(el.x - box.x), y: clean(el.y - box.y) })),
  };
  const topIndex = Math.max(...siblings.map((el, i) => (picked.has(el.id) ? i : -1)));
  return withSiblings(page, parent, (list) => {
    const out: Element[] = [];
    list.forEach((el, i) => {
      if (i === topIndex) out.push(group);
      else if (!picked.has(el.id)) out.push(el);
    });
    return out;
  });
}

/** Ungroups: the children take the group's place, with the same look (rotation and opacity folded in). */
export function ungroupElement(page: Page, groupId: string): { page: Page; childIds: string[] } | null {
  const found = locate(page.elements, groupId);
  if (!found || found.element.type !== 'group') return null;
  const group = found.element;
  const parentGroups = found.parents;
  const children = group.children.map((child) => {
    const moved = reparent(child, [...parentGroups, group], parentGroups);
    return { ...moved, opacity: clean(moved.opacity * group.opacity), hidden: moved.hidden || group.hidden } as Element;
  });
  const parent = lastOf(parentGroups)?.id ?? null;
  return {
    page: withSiblings(page, parent, (list) => list.flatMap((el) => (el.id === groupId ? children : [el]))),
    childIds: children.map((c) => c.id),
  };
}

/** Moves an element in the tree (layers panel drag) keeping its look. */
export function moveInTree(page: Page, id: string, targetId: string, position: 'before' | 'after' | 'inside'): Page {
  if (id === targetId) return page;
  const source = locate(page.elements, id);
  const target = locate(page.elements, targetId);
  if (!source || !target) return page;
  // can't move a group into itself
  if (subtreeIds(source.element).includes(targetId)) return page;
  if (position === 'inside' && target.element.type !== 'group') return page;

  const without = removeElements(page, [id]);
  const after = locate(without.elements, targetId)!;
  const newParents = position === 'inside' ? [...after.parents, after.element as GroupElement] : after.parents;
  const moved = reparent(source.element, source.parents, newParents);
  const parent = lastOf(newParents)?.id ?? null;
  return withSiblings(without, parent, (list) => {
    if (position === 'inside') return [...list, moved];
    const index = list.findIndex((el) => el.id === targetId);
    const out = [...list];
    out.splice(position === 'before' ? index : index + 1, 0, moved);
    return out;
  });
}

export type ReorderMode = 'forward' | 'backward' | 'front' | 'back';

/** Changes the layer order among siblings (later = more in front). */
export function reorderElements(page: Page, ids: string[], mode: ReorderMode): Page {
  let result = page;
  const byParent = new Map<string | null, Set<string>>();
  for (const id of ids) {
    const p = parentId(result, id);
    if (p === undefined) continue;
    if (!byParent.has(p)) byParent.set(p, new Set());
    byParent.get(p)!.add(id);
  }
  for (const [parent, set] of byParent) {
    result = withSiblings(result, parent, (list) => {
      const picked = list.filter((el) => set.has(el.id));
      const rest = list.filter((el) => !set.has(el.id));
      if (mode === 'front') return [...rest, ...picked];
      if (mode === 'back') return [...picked, ...rest];
      const out = [...list];
      if (mode === 'forward') {
        for (let i = out.length - 2; i >= 0; i--) {
          if (set.has(out[i].id) && !set.has(out[i + 1].id)) [out[i], out[i + 1]] = [out[i + 1], out[i]];
        }
      } else {
        for (let i = 1; i < out.length; i++) {
          if (set.has(out[i].id) && !set.has(out[i - 1].id)) [out[i], out[i - 1]] = [out[i - 1], out[i]];
        }
      }
      return out;
    });
  }
  return result;
}

/** Copies of the elements (same parent), 10 pt to the right and down, right above each original. */
export function duplicateElements(page: Page, ids: string[], makeId: () => string): { page: Page; newIds: string[] } {
  const newIds: string[] = [];
  let result = page;
  for (const id of ids) {
    const found = locate(result.elements, id);
    if (!found) continue;
    const copy = cloneWithNewIds(found.element, makeId);
    const [lx, ly] = toLocalVector(found.parents, 10, 10);
    const placed = { ...copy, x: clean(copy.x + lx), y: clean(copy.y + ly), locked: false } as Element;
    newIds.push(placed.id);
    const parent = lastOf(found.parents)?.id ?? null;
    result = withSiblings(result, parent, (list) => {
      const out = [...list];
      out.splice(out.findIndex((el) => el.id === id) + 1, 0, placed);
      return out;
    });
  }
  return { page: result, newIds };
}

// ---------------------------------------------------------------------
// Alignment and distribution (design §8)
// ---------------------------------------------------------------------

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

const isLocked = (page: Page, id: string) => {
  const found = locate(page.elements, id);
  return !found || found.element.locked || found.parents.some((g) => g.locked);
};

/**
 * 1 item → aligned to the page; 2 or more → to the box around the
 * selection (between themselves). Rotated elements use their rotated box.
 * Locked ones don't move (`ignored`).
 */
export function alignElements(doc: TemplateDocument, page: Page, ids: string[], mode: AlignMode): { page: Page; ignored: number } {
  const boxes = ids.map((id) => ({ id, box: pageBounds(page, id) })).filter((b): b is { id: string; box: Rect } => b.box !== null);
  if (boxes.length === 0) return { page, ignored: 0 };
  const { width, height } = pageDimensions(doc);
  const ref = boxes.length === 1 ? { x: 0, y: 0, width, height } : unionRects(boxes.map((b) => b.box))!;
  let result = page;
  let ignored = 0;
  for (const { id, box } of boxes) {
    if (isLocked(result, id)) {
      ignored += 1;
      continue;
    }
    let dx = 0;
    let dy = 0;
    if (mode === 'left') dx = ref.x - box.x;
    if (mode === 'hcenter') dx = ref.x + ref.width / 2 - (box.x + box.width / 2);
    if (mode === 'right') dx = ref.x + ref.width - (box.x + box.width);
    if (mode === 'top') dy = ref.y - box.y;
    if (mode === 'vcenter') dy = ref.y + ref.height / 2 - (box.y + box.height / 2);
    if (mode === 'bottom') dy = ref.y + ref.height - (box.y + box.height);
    result = moveElements(result, [id], dx, dy).page;
  }
  return { page: result, ignored };
}

/**
 * Equal gaps between 3 or more items; the first and last (by position)
 * stay. Locked items are left out (`ignored`).
 */
export function distributeElements(page: Page, ids: string[], axis: 'horizontal' | 'vertical'): { page: Page; ignored: number } {
  const ignored = ids.filter((id) => isLocked(page, id)).length;
  const items = ids
    .filter((id) => !isLocked(page, id))
    .map((id) => ({ id, box: pageBounds(page, id)! }))
    .filter((i) => i.box);
  if (items.length < 3) return { page, ignored };
  const start = (r: Rect) => (axis === 'horizontal' ? r.x : r.y);
  const size = (r: Rect) => (axis === 'horizontal' ? r.width : r.height);
  items.sort((a, b) => start(a.box) - start(b.box));
  const first = items[0].box;
  const last = items[items.length - 1].box;
  const span = start(last) + size(last) - start(first);
  const gap = (span - items.reduce((sum, i) => sum + size(i.box), 0)) / (items.length - 1);
  let result = page;
  let cursor = start(first) + size(first) + gap;
  for (const item of items.slice(1, -1)) {
    const delta = cursor - start(item.box);
    result = moveElements(result, [item.id], axis === 'horizontal' ? delta : 0, axis === 'vertical' ? delta : 0).page;
    cursor += size(item.box) + gap;
  }
  return { page: result, ignored };
}

// ---------------------------------------------------------------------
// Tables (T7)
// ---------------------------------------------------------------------

const MIN_TRACK = 5;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Box = sum of the columns × sum of the (minimum) rows. */
export function syncTableBox(table: TableElement): TableElement {
  return { ...table, width: clean(sum(table.columns)), height: clean(sum(table.rows)) };
}

/** Index of the declared cell that covers (row, col), or -1 (an implicit empty cell). */
export function coveringCell(table: TableElement, row: number, col: number): number {
  return table.cells.findIndex((c) => row >= c.row && row < c.row + c.rowSpan && col >= c.col && col < c.col + c.colSpan);
}

/** The cell at (row, col) as laid out: its origin and spans (implicit cells are 1×1). */
export function cellAt(table: TableElement, row: number, col: number): TableCell {
  const index = coveringCell(table, row, col);
  return index >= 0 ? table.cells[index] : { row, col, rowSpan: 1, colSpan: 1 };
}

/** Changes the cell at (row, col) (its covering cell), making it explicit if needed. */
export function updateCell(table: TableElement, row: number, col: number, fn: (cell: TableCell) => TableCell): TableElement {
  const index = coveringCell(table, row, col);
  if (index >= 0) return { ...table, cells: table.cells.map((c, i) => (i === index ? fn(c) : c)) };
  return { ...table, cells: [...table.cells, fn({ row, col, rowSpan: 1, colSpan: 1 })] };
}

type Axis = 'row' | 'col';
const spanKey = (axis: Axis) => (axis === 'row' ? 'rowSpan' : 'colSpan');

function insertTrack(table: TableElement, axis: Axis, at: number, size?: number): TableElement {
  const tracks = axis === 'row' ? table.rows : table.columns;
  const index = Math.max(0, Math.min(at, tracks.length));
  const fresh = size ?? tracks[Math.max(0, index - 1)] ?? tracks[0];
  const nextTracks = [...tracks.slice(0, index), fresh, ...tracks.slice(index)];
  const span = spanKey(axis);
  const cells = table.cells.map((cell) => {
    const start = cell[axis];
    if (start >= index) return { ...cell, [axis]: start + 1 };
    if (start < index && index < start + cell[span]) return { ...cell, [span]: cell[span] + 1 };
    return cell;
  });
  return syncTableBox({ ...table, [axis === 'row' ? 'rows' : 'columns']: nextTracks, cells });
}

function removeTrack(table: TableElement, axis: Axis, at: number): TableElement {
  const tracks = axis === 'row' ? table.rows : table.columns;
  if (tracks.length <= 1 || at < 0 || at >= tracks.length) return table;
  const span = spanKey(axis);
  const cells: TableCell[] = [];
  for (const cell of table.cells) {
    const start = cell[axis];
    const end = start + cell[span];
    if (start === at && cell[span] === 1) continue;
    if (start > at) cells.push({ ...cell, [axis]: start - 1 });
    else if (at < end) cells.push({ ...cell, [span]: cell[span] - 1 });
    else cells.push(cell);
  }
  const nextTracks = tracks.filter((_, i) => i !== at);
  return syncTableBox({ ...table, [axis === 'row' ? 'rows' : 'columns']: nextTracks, cells });
}

export const insertTableRow = (table: TableElement, at: number, height?: number) => insertTrack(table, 'row', at, height);
export const removeTableRow = (table: TableElement, at: number) => removeTrack(table, 'row', at);
export const insertTableColumn = (table: TableElement, at: number, width?: number) => insertTrack(table, 'col', at, width);
export const removeTableColumn = (table: TableElement, at: number) => removeTrack(table, 'col', at);

export interface CellRange {
  row1: number;
  col1: number;
  row2: number;
  col2: number;
}

/** The range grown until no merged cell crosses its border. */
export function expandRange(table: TableElement, range: CellRange): CellRange {
  let r = {
    row1: Math.min(range.row1, range.row2),
    col1: Math.min(range.col1, range.col2),
    row2: Math.max(range.row1, range.row2),
    col2: Math.max(range.col1, range.col2),
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const c of table.cells) {
      const inside = c.row <= r.row2 && c.row + c.rowSpan - 1 >= r.row1 && c.col <= r.col2 && c.col + c.colSpan - 1 >= r.col1;
      if (!inside) continue;
      const next = {
        row1: Math.min(r.row1, c.row),
        col1: Math.min(r.col1, c.col),
        row2: Math.max(r.row2, c.row + c.rowSpan - 1),
        col2: Math.max(r.col2, c.col + c.colSpan - 1),
      };
      if (next.row1 !== r.row1 || next.col1 !== r.col1 || next.row2 !== r.row2 || next.col2 !== r.col2) {
        r = next;
        changed = true;
      }
    }
  }
  return r;
}

const hasText = (content: TextContent | undefined) =>
  Boolean(content?.paragraphs.some((p) => p.runs.some((run) => ('variable' in run ? true : run.text.trim() !== ''))));

/**
 * Merges the range into its top-left cell. The texts of the merged cells
 * are kept, one after the other (top-left first).
 */
export function mergeCells(table: TableElement, range: CellRange): TableElement {
  const r = expandRange(table, range);
  if (r.row1 === r.row2 && r.col1 === r.col2) return table;
  const inside = (c: TableCell) => c.row >= r.row1 && c.row <= r.row2 && c.col >= r.col1 && c.col <= r.col2;
  const covered = table.cells.filter(inside).sort((a, b) => a.row - b.row || a.col - b.col);
  const anchor = covered.find((c) => c.row === r.row1 && c.col === r.col1) ?? { row: r.row1, col: r.col1, rowSpan: 1, colSpan: 1 };
  const withText = covered.filter((c) => hasText(c.content));
  let content = anchor.content;
  if (withText.length > 0) {
    const first = withText[0].content!;
    content = { ...first, paragraphs: withText.flatMap((c) => c.content!.paragraphs) };
  }
  const merged: TableCell = {
    ...anchor,
    row: r.row1,
    col: r.col1,
    rowSpan: r.row2 - r.row1 + 1,
    colSpan: r.col2 - r.col1 + 1,
    ...(content ? { content } : {}),
  };
  return { ...table, cells: [...table.cells.filter((c) => !inside(c)), merged] };
}

/** Undoes the merge of the cell covering (row, col): it becomes 1×1, the others empty. */
export function unmergeCell(table: TableElement, row: number, col: number): TableElement {
  const index = coveringCell(table, row, col);
  if (index < 0) return table;
  const cell = table.cells[index];
  if (cell.rowSpan === 1 && cell.colSpan === 1) return table;
  return { ...table, cells: table.cells.map((c, i) => (i === index ? { ...c, rowSpan: 1, colSpan: 1 } : c)) };
}

/**
 * Drags the divider after column/row `index` by `delta`: the neighbour
 * gives or takes the difference (the table keeps its size), except for
 * the last divider, which resizes the table.
 */
export function moveTableDivider(table: TableElement, axis: 'column' | 'row', index: number, delta: number): TableElement {
  const tracks = [...(axis === 'column' ? table.columns : table.rows)];
  if (index < 0 || index >= tracks.length) return table;
  if (index === tracks.length - 1) {
    tracks[index] = clean(Math.max(MIN_TRACK, tracks[index] + delta));
  } else {
    const total = tracks[index] + tracks[index + 1];
    const first = Math.min(total - MIN_TRACK, Math.max(MIN_TRACK, tracks[index] + delta));
    tracks[index] = clean(first);
    tracks[index + 1] = clean(total - first);
  }
  return syncTableBox({ ...table, [axis === 'column' ? 'columns' : 'rows']: tracks });
}

// ---------------------------------------------------------------------
// Variables
// ---------------------------------------------------------------------

function mapContents(doc: TemplateDocument, fn: (content: TextContent) => TextContent): TemplateDocument {
  const visit = (el: Element): Element => {
    if (el.type === 'text') {
      const next = fn(el);
      return { ...el, style: next.style, paragraphs: next.paragraphs, verticalAlign: next.verticalAlign };
    }
    if (el.type === 'table') return { ...el, cells: el.cells.map((c) => (c.content ? { ...c, content: fn(c.content) } : c)) };
    return el;
  };
  return { ...doc, pages: doc.pages.map((page) => ({ ...page, elements: mapElements(page.elements, visit) })) };
}

/** Where a variable is used: tags in texts/cells and compositions that reference it. */
export function variableUsage(doc: TemplateDocument, name: string): { tags: number; compositions: string[] } {
  let tags = 0;
  mapContents(doc, (content) => {
    for (const p of content.paragraphs) for (const run of p.runs) if ('variable' in run && run.variable === name) tags += 1;
    return content;
  });
  const compositions = doc.variables
    .filter((v) => v.source.kind === 'composition' && compositionReferences(v.source.template).includes(name))
    .map((v) => v.name);
  return { tags, compositions };
}

/** Renames a variable everywhere: its definition, the tags and the compositions. */
export function renameVariable(doc: TemplateDocument, from: string, to: string): TemplateDocument {
  if (from === to) return doc;
  const pattern = new RegExp(`\\{${from}\\}`, 'g');
  const renamed = mapContents(doc, (content) => ({
    ...content,
    paragraphs: content.paragraphs.map((p) => ({
      ...p,
      runs: p.runs.map((run) => ('variable' in run && run.variable === from ? { ...run, variable: to } : run)),
    })),
  }));
  return {
    ...renamed,
    variables: renamed.variables.map((v) => {
      const own = v.name === from ? { ...v, name: to } : v;
      if (own.source.kind !== 'composition') return own;
      return { ...own, source: { ...own.source, template: own.source.template.replace(pattern, `{${to}}`) } };
    }),
    systemDefaults: renamed.systemDefaults,
  };
}

/** Colors used in the document (the color picker's "cores deste template"). */
export function documentColors(doc: TemplateDocument): string[] {
  const colors = new Set<string>();
  const addContent = (content: TextContent) => {
    colors.add(content.style.color);
    for (const p of content.paragraphs) for (const run of p.runs) if (run.style?.color) colors.add(run.style.color);
  };
  for (const page of doc.pages) {
    mapElements(page.elements, (el) => {
      if (el.type === 'text') addContent(el);
      if (el.type === 'line') colors.add(el.stroke.color);
      if (el.type === 'ellipse' || el.type === 'polygon') {
        if (el.fill) colors.add(el.fill.color);
        if (el.stroke) colors.add(el.stroke.color);
      }
      if (el.type === 'table') {
        colors.add(el.style.color);
        if (el.border) colors.add(el.border.color);
        for (const cell of el.cells) {
          if (cell.content) addContent(cell.content);
          if (cell.fill) colors.add(cell.fill.color);
        }
      }
      return el;
    });
  }
  return [...colors];
}

/** Matrix product re-exported for the editor (screen ↔ page). */
export { multiply as multiplyMatrix };
