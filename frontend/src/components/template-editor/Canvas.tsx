"use client";

// The page being edited (docs/templates/design.md §5.2, §15; T5–T8):
//
//   - the engine's drawing (SvgPage) with an invisible hit area per item;
//   - click selects (Shift adds/removes), dragging on the empty page
//     selects by area; a click on a group selects the group, a double
//     click selects the item inside it; double click on a text edits it;
//     a locked item is left out: a click goes through it, a drag over it
//     doesn't take it, only a double click (or the layers) selects it;
//   - drag to move (magnetic guides on the page edges and center and on
//     the other items; hold Alt to turn them off), handles to resize (Shift
//     keeps the proportion; images keep it by default) and to rotate
//     (Shift: steps of 15°); lines have one handle per end;
//   - a selected table: click/drag on cells selects them, double click
//     edits the cell's text, the dividers resize columns and rows, the grip
//     at its corner moves it;
//   - Ctrl + mouse wheel zooms around the pointer.
//
// Selection and transformation are drawn here in SVG instead of using
// react-moveable/selecto: the engine already gives every box and matrix,
// and handles in the page's own coordinates work the same at any zoom and
// rotation (decision recorded in the design, §5.2).

import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  apply,
  applyBox,
  cellAt,
  documentColors,
  expandRange,
  layoutTable,
  layoutTextElement,
  locate,
  moveElements,
  moveLineEnd,
  moveTableDivider,
  pageBounds,
  pageDimensions,
  resizeBox,
  unionRects,
  updateCell,
  updateElements,
  worldMatrix,
  multiplyMatrix,
  translate,
  type DocumentLayout,
  type Element,
  type Matrix,
  type Page,
  type Rect,
  type ResizeHandle,
  type TableElement,
  type TextElement,
  type TextContent,
} from "@certificados/template-engine";
import { PageDrawing } from "./SvgPage";
import { resources } from "./resources";
import { TextEditor } from "./TextEditor";
import { ElementFormatBar, barPosition } from "./FormatBar";
import { fixBox, limitTextWidth } from "./actions";
import { useEditor, type EditorStore } from "./store";
import { displayValues } from "./useLayout";
import { signatureConflicts, signatureZones } from "./signature";

const PAD = 48;
const SNAP_PX = 6;
const HANDLES: ResizeHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const HANDLE_POS: Record<ResizeHandle, [number, number]> = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  e: [1, 0.5],
  se: [1, 1],
  s: [0.5, 1],
  sw: [0, 1],
  w: [0, 0.5],
};
const CURSORS: Record<ResizeHandle, string> = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize" };

function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c || 1;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

const rotationOf = (m: Matrix) => (Math.atan2(m[1], m[0]) * 180) / Math.PI;

/** Box of an element for hit testing and outlines (tables: their real height). */
function hitBox(el: Element, tableHeights: Map<string, number>): Rect {
  const height = el.type === "table" ? Math.max(el.height, tableHeights.get(el.id) ?? 0) : el.height;
  let x = 0;
  let y = 0;
  let width = el.width;
  let h = height;
  if (width < 6) {
    x -= (6 - width) / 2;
    width = 6;
  }
  if (h < 6) {
    y -= (6 - h) / 2;
    h = 6;
  }
  return { x, y, width, height: h };
}

const corners = (m: Matrix, r: Rect) =>
  [apply(m, r.x, r.y), apply(m, r.x + r.width, r.y), apply(m, r.x + r.width, r.y + r.height), apply(m, r.x, r.y + r.height)]
    .map((p) => p.join(","))
    .join(" ");

type Drag =
  | { kind: "move"; start: [number, number]; ids: string[]; base: Page; moved: boolean; box: Rect | null; toggle: string | null }
  | { kind: "marquee"; start: [number, number]; additive: boolean }
  | { kind: "resize"; id: string; handle: ResizeHandle; start: [number, number]; base: Page; el: Element; rotation: number }
  | { kind: "rotate"; id: string; base: Page; center: [number, number]; parentRotation: number }
  | { kind: "line"; id: string; end: "from" | "to"; base: Page }
  | { kind: "divider"; id: string; axis: "column" | "row"; index: number; start: [number, number]; base: Page; rotation: number }
  | { kind: "cells"; id: string; anchor: { row: number; col: number } };

export function Canvas({ store, layout }: { store: EditorStore; layout: DocumentLayout }) {
  const doc = useEditor(store, (s) => s.doc);
  const pageIndex = useEditor(store, (s) => s.pageIndex);
  const selection = useEditor(store, (s) => s.selection);
  const zoom = useEditor(store, (s) => s.zoom);
  const editingId = useEditor(store, (s) => s.editingId);
  const tableCell = useEditor(store, (s) => s.tableCell);
  const dragging = useEditor(store, (s) => s.dragging);
  const showSignature = useEditor(store, (s) => s.showSignature);

  const page = doc.pages[pageIndex];
  const pageLayout = layout.pages[pageIndex];
  const { width: W, height: H } = pageDimensions(doc);
  const scrollRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });
  const z = zoom > 0 ? zoom : 1;

  const values = useMemo(() => displayValues(doc), [doc]);
  const templateColors = useMemo(() => documentColors(doc), [doc]);

  // real height of the tables (rows grow with their content)
  const tables = useMemo(() => {
    const map = new Map<string, { el: TableElement; layout: ReturnType<typeof layoutTable> }>();
    const visit = (els: Element[]) => {
      for (const el of els) {
        if (el.type === "table") map.set(el.id, { el, layout: layoutTable(el, { fonts: resources.provider, values }) });
        if (el.type === "group") visit(el.children);
      }
    };
    visit(page.elements);
    return map;
    // pageLayout changes when fonts arrive
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, values, pageLayout]);
  // variable size: the scale of the text being edited (fonts arriving change pageLayout)
  const editingScale = useMemo(() => {
    const found = editingId ? locate(page.elements, editingId) : null;
    const el = found?.element;
    if (!el || el.type !== "text" || !el.fitText || el.box !== "fixed") return 1;
    return layoutTextElement(el, { fonts: resources.provider, values }).scale;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, editingId, values, pageLayout]);
  const tableHeights = useMemo(() => new Map([...tables].map(([id, t]) => [id, t.layout.height])), [tables]);

  const overflowIds = useMemo(
    () => new Set(layout.warnings.filter((w) => w.pageIndex === pageIndex && w.code === "overflow").map((w) => w.elementId)),
    [layout, pageIndex]
  );

  // digital signature area (recomputed while dragging: the warning shows live);
  // turned off, only the parts some item touches show up
  const signatureHits = useMemo(() => signatureConflicts(page, W, H).filter((c) => !c.ignored), [page, W, H]);
  const signature = useMemo(() => {
    const touched = new Set(signatureHits.flatMap((c) => c.zones));
    return signatureZones(W, H).filter((zone) => showSignature || touched.has(zone.key));
  }, [W, H, showSignature, signatureHits]);

  // Fit when asked (zoom ≤ 0) -------------------------------------------
  // The page and its margin must fit with no scrollbar: measured without
  // the scrollbars showing now (they go away once it fits), rounded down,
  // with a pixel to spare. While fitted, resizing the window or a side
  // column fits again; any other zoom ends that.
  const fitting = useRef(false);
  const lastFit = useRef(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const fit = () => {
      const width = el.offsetWidth - 2 * PAD - 1;
      const height = el.offsetHeight - 2 * PAD - 1;
      const z = Math.max(0.1, Math.floor(Math.min(width / W, height / H) * 1000) / 1000);
      fitting.current = true;
      lastFit.current = z;
      if (store.getState().zoom !== z) store.set({ zoom: z });
    };
    const current = store.getState().zoom;
    if (current > 0 && current !== lastFit.current) fitting.current = false;
    if (current <= 0 || fitting.current) fit();
    const observer = new ResizeObserver(() => fitting.current && fit());
    observer.observe(el);
    return () => observer.disconnect();
  }, [zoom, W, H, store]);

  // Ctrl + wheel zoom around the pointer --------------------------------
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const current = store.getState().zoom;
      const next = Math.max(0.1, Math.min(6, current * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
      const rect = el.getBoundingClientRect();
      const ox = e.clientX - rect.left;
      const oy = e.clientY - rect.top;
      const px = (el.scrollLeft + ox - PAD) / current;
      const py = (el.scrollTop + oy - PAD) / current;
      store.set({ zoom: Math.round(next * 1000) / 1000 });
      requestAnimationFrame(() => {
        el.scrollLeft = px * next + PAD - ox;
        el.scrollTop = py * next + PAD - oy;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [store]);

  const toPage = (clientX: number, clientY: number): [number, number] => {
    const rect = svgRef.current!.getBoundingClientRect();
    return [(clientX - rect.left) / z, (clientY - rect.top) / z];
  };

  /** Deepest visible element under the point, front-most first. */
  const deepHit = (elements: Element[], point: [number, number], parent: Matrix): Element | null => {
    for (let i = elements.length - 1; i >= 0; i--) {
      const el = elements[i];
      if (el.hidden) continue;
      const m = worldOf(parent, el);
      if (el.type === "group") {
        const inner = deepHit(el.children, point, m);
        if (inner) return inner;
        // a group with a background or border: its box is a target too
        if (el.background || el.border) {
          const [gx, gy] = apply(invert(m), point[0], point[1]);
          if (gx >= 0 && gx <= el.width && gy >= 0 && gy <= el.height) return el;
        }
        continue;
      }
      const [lx, ly] = apply(invert(m), point[0], point[1]);
      const r = hitBox(el, tableHeights);
      if (lx >= r.x && lx <= r.x + r.width && ly >= r.y && ly <= r.y + r.height) return el;
    }
    return null;
  };

  const tableCellAt = (tableId: string, point: [number, number]): { row: number; col: number } | null => {
    const t = tables.get(tableId);
    const m = worldMatrix(page, tableId);
    if (!t || !m) return null;
    const [lx, ly] = apply(invert(m), point[0], point[1]);
    const col = t.layout.columnX.findIndex((x, i) => i < t.layout.columnX.length - 1 && lx >= x && lx < t.layout.columnX[i + 1]);
    const row = t.layout.rowY.findIndex((y, i) => i < t.layout.rowY.length - 1 && ly >= y && ly < t.layout.rowY[i + 1]);
    return col >= 0 && row >= 0 ? { row, col } : null;
  };

  // Snapping ------------------------------------------------------------
  const snapTargets = (exclude: Set<string>) => {
    const xs = [0, W / 2, W];
    const ys = [0, H / 2, H];
    for (const el of page.elements) {
      if (exclude.has(el.id) || el.hidden) continue;
      const b = pageBounds(page, el.id);
      if (!b) continue;
      xs.push(b.x, b.x + b.width / 2, b.x + b.width);
      ys.push(b.y, b.y + b.height / 2, b.y + b.height);
    }
    return { xs, ys };
  };

  const snap = (box: Rect, targets: { xs: number[]; ys: number[] }) => {
    const limit = SNAP_PX / z;
    const best = (edges: number[], candidates: number[]) => {
      let found: { delta: number; at: number } | null = null;
      for (const edge of edges) {
        for (const c of candidates) {
          const delta = c - edge;
          if (Math.abs(delta) <= limit && (!found || Math.abs(delta) < Math.abs(found.delta))) found = { delta, at: c };
        }
      }
      return found;
    };
    const bx = best([box.x, box.x + box.width / 2, box.x + box.width], targets.xs);
    const by = best([box.y, box.y + box.height / 2, box.y + box.height], targets.ys);
    return { dx: bx?.delta ?? 0, dy: by?.delta ?? 0, guides: { x: bx ? [bx.at] : [], y: by ? [by.at] : [] } };
  };

  // Pointer handling ----------------------------------------------------
  const listen = (onMove: (e: PointerEvent) => void, onUp: (e: PointerEvent) => void) => {
    const move = (e: PointerEvent) => onMove(e);
    const up = (e: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      onUp(e);
      drag.current = null;
      setGuides({ x: [], y: [] });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const finishEditing = () => {
    if (store.getState().editingId) store.set({ editingId: null });
  };

  const startMove = (e: ReactPointerEvent, ids: string[], toggle: string | null) => {
    const start = toPage(e.clientX, e.clientY);
    const base = store.page;
    const box = unionRects(ids.map((id) => pageBounds(base, id)).filter((b): b is Rect => b !== null));
    const targets = snapTargets(new Set(ids));
    drag.current = { kind: "move", start, ids, base, moved: false, box, toggle };
    store.beginGesture();
    listen(
      (ev) => {
        const d = drag.current;
        if (!d || d.kind !== "move") return;
        const [px, py] = toPage(ev.clientX, ev.clientY);
        let dx = px - d.start[0];
        let dy = py - d.start[1];
        if (!d.moved && Math.hypot(dx, dy) * z < 3) return;
        d.moved = true;
        if (ev.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        if (d.box && !ev.altKey) {
          const s = snap({ ...d.box, x: d.box.x + dx, y: d.box.y + dy }, targets);
          dx += s.dx;
          dy += s.dy;
          setGuides(s.guides);
        } else {
          setGuides({ x: [], y: [] });
        }
        store.previewPage(() => moveElements(d.base, d.ids, dx, dy).page);
      },
      () => {
        const d = drag.current;
        store.endGesture();
        if (d?.kind === "move" && !d.moved && d.toggle) {
          const sel = store.getState().selection;
          store.select(sel.filter((id) => id !== d.toggle));
        }
        if (d?.kind === "move" && d.moved) {
          const ignored = d.ids.filter((id) => {
            const f = locate(d.base.elements, id);
            return f && (f.element.locked || f.parents.some((g) => g.locked));
          }).length;
          if (ignored) store.notify(`${ignored} item(ns) bloqueado(s) não se moveram`);
        }
      }
    );
  };

  const onElementDown = (e: ReactPointerEvent, el: Element) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    finishEditing();
    const point = toPage(e.clientX, e.clientY);
    const sel = store.getState().selection;
    // an item inside a group already selected keeps being the target
    const nested = sel.find((id) => id !== el.id && locate(page.elements, id)?.parents.some((g) => g.id === el.id));
    const target = nested ?? el.id;

    if (el.type === "table" && sel.length === 1 && sel[0] === el.id) {
      const cell = tableCellAt(el.id, point);
      if (cell) {
        startCells(el.id, cell, e.shiftKey);
        return;
      }
    }
    // Shift or Ctrl (⌘ on Mac) adds to the selection; on a selected item, a click without dragging removes it
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      if (sel.includes(target)) {
        startMove(e, sel, target);
        return;
      }
      const next = [...sel, target];
      store.select(next);
      startMove(e, next, null);
      return;
    }
    const next = sel.includes(target) ? sel : [target];
    if (next !== sel) store.select(next);
    startMove(e, next, null);
  };

  const startCells = (tableId: string, cell: { row: number; col: number }, extend: boolean) => {
    const current = store.getState().tableCell;
    const anchor = extend && current?.tableId === tableId ? { row: current.range.row1, col: current.range.col1 } : cell;
    const table = tables.get(tableId)?.el;
    if (!table) return;
    const rangeTo = (c: { row: number; col: number }) => expandRange(table, { row1: anchor.row, col1: anchor.col, row2: c.row, col2: c.col });
    store.set({ tableCell: { tableId, range: rangeTo(cell) }, editingId: null });
    drag.current = { kind: "cells", id: tableId, anchor };
    listen(
      (ev) => {
        const c = tableCellAt(tableId, toPage(ev.clientX, ev.clientY));
        if (c) store.set({ tableCell: { tableId, range: rangeTo(c) } });
      },
      () => {}
    );
  };

  const onDoubleClick = (e: ReactMouseEvent) => {
    const point = toPage(e.clientX, e.clientY);
    const sel = store.getState().selection;
    if (sel.length === 1) {
      const found = locate(page.elements, sel[0]);
      if (found?.element.type === "table") {
        const cell = tableCellAt(found.element.id, point);
        if (cell && !found.element.locked) {
          const origin = cellAt(found.element, cell.row, cell.col);
          store.set({ tableCell: { tableId: found.element.id, range: { row1: origin.row, col1: origin.col, row2: origin.row, col2: origin.col } }, editingId: found.element.id });
          return;
        }
      }
    }
    const hit = deepHit(page.elements, point, [1, 0, 0, 1, 0, 0]);
    if (!hit) return;
    // a locked item (a single click goes through it) is selected with a
    // double click: the outermost locked one, and never edited
    const found = locate(page.elements, hit.id);
    const locked = found && [...found.parents, found.element].find((x) => x.locked);
    if (locked) {
      store.select([locked.id]);
      return;
    }
    if (hit.type === "text" && sel.includes(hit.id)) {
      store.set({ selection: [hit.id], editingId: hit.id });
      return;
    }
    store.select([hit.id]);
    if (hit.type === "text") store.set({ editingId: hit.id });
  };

  const onBackgroundDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    finishEditing();
    const start = toPage(e.clientX, e.clientY);
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const before = additive ? store.getState().selection : [];
    if (!additive) store.select([]);
    store.set({ tableCell: null });
    drag.current = { kind: "marquee", start, additive };
    listen(
      (ev) => {
        const [x, y] = toPage(ev.clientX, ev.clientY);
        setMarquee({ x: Math.min(x, start[0]), y: Math.min(y, start[1]), width: Math.abs(x - start[0]), height: Math.abs(y - start[1]) });
      },
      (ev) => {
        const [x, y] = toPage(ev.clientX, ev.clientY);
        const r = { x: Math.min(x, start[0]), y: Math.min(y, start[1]), width: Math.abs(x - start[0]), height: Math.abs(y - start[1]) };
        setMarquee(null);
        if (r.width * z < 3 && r.height * z < 3) return;
        const current = store.page;
        const hits = current.elements
          .filter((el) => !el.hidden && !el.locked)
          .filter((el) => {
            const b = pageBounds(current, el.id);
            return b && b.x < r.x + r.width && b.x + b.width > r.x && b.y < r.y + r.height && b.y + b.height > r.y;
          })
          .map((el) => el.id);
        store.select([...new Set([...before, ...hits])]);
      }
    );
  };

  const startResize = (e: ReactPointerEvent, el: Element, handle: ResizeHandle) => {
    e.stopPropagation();
    const m = worldMatrix(store.page, el.id)!;
    drag.current = { kind: "resize", id: el.id, handle, start: toPage(e.clientX, e.clientY), base: store.page, el, rotation: rotationOf(m) };
    store.beginGesture();
    listen(
      (ev) => {
        const d = drag.current;
        if (!d || d.kind !== "resize") return;
        const [px, py] = toPage(ev.clientX, ev.clientY);
        const dx = px - d.start[0];
        const dy = py - d.start[1];
        const r = (d.rotation * Math.PI) / 180;
        const du = dx * Math.cos(r) + dy * Math.sin(r);
        const dv = -dx * Math.sin(r) + dy * Math.cos(r);
        const keep = (d.el.type === "image" || d.el.type === "polygon") && d.el.keepAspect ? !ev.shiftKey : ev.shiftKey;
        const box = resizeBox(d.el, d.handle, du, dv, keep);
        // resizing an automatic text box: only the width keeps the height automatic, anything else fixes it
        const widthOnly = d.handle === "e" || d.handle === "w";
        store.previewPage(() => updateElements(d.base, [d.id], (current) => fixBox(applyBox(current, box), widthOnly)));
      },
      () => store.endGesture()
    );
  };

  const startRotate = (e: ReactPointerEvent, el: Element) => {
    e.stopPropagation();
    const m = worldMatrix(store.page, el.id)!;
    const center = apply(m, el.width / 2, el.height / 2);
    drag.current = { kind: "rotate", id: el.id, base: store.page, center, parentRotation: rotationOf(m) - el.rotation };
    store.beginGesture();
    listen(
      (ev) => {
        const d = drag.current;
        if (!d || d.kind !== "rotate") return;
        const [px, py] = toPage(ev.clientX, ev.clientY);
        // the handle hangs below the box: pointing straight down is 0°
        let angle = (Math.atan2(py - d.center[1], px - d.center[0]) * 180) / Math.PI - 90;
        if (ev.shiftKey) angle = Math.round(angle / 15) * 15;
        else if (Math.abs(angle - Math.round(angle / 90) * 90) < 3) angle = Math.round(angle / 90) * 90;
        let local = angle - d.parentRotation;
        local = ((((local + 180) % 360) + 360) % 360) - 180;
        const rounded = Math.round(local * 10) / 10;
        store.previewPage(() => updateElements(d.base, [d.id], (current) => ({ ...current, rotation: rounded })));
      },
      () => store.endGesture()
    );
  };

  const startLineEnd = (e: ReactPointerEvent, id: string, end: "from" | "to") => {
    e.stopPropagation();
    drag.current = { kind: "line", id, end, base: store.page };
    store.beginGesture();
    const targets = snapTargets(new Set([id]));
    listen(
      (ev) => {
        const d = drag.current;
        if (!d || d.kind !== "line") return;
        let [px, py] = toPage(ev.clientX, ev.clientY);
        if (!ev.altKey) {
          const s = snap({ x: px, y: py, width: 0, height: 0 }, targets);
          px += s.dx;
          py += s.dy;
          setGuides(s.guides);
        }
        store.previewPage(() => moveLineEnd(d.base, d.id, d.end, [px, py]));
      },
      () => store.endGesture()
    );
  };

  const startDivider = (e: ReactPointerEvent, id: string, axis: "column" | "row", index: number) => {
    e.stopPropagation();
    const m = worldMatrix(store.page, id)!;
    drag.current = { kind: "divider", id, axis, index, start: toPage(e.clientX, e.clientY), base: store.page, rotation: rotationOf(m) };
    store.beginGesture();
    listen(
      (ev) => {
        const d = drag.current;
        if (!d || d.kind !== "divider") return;
        const [px, py] = toPage(ev.clientX, ev.clientY);
        const r = (d.rotation * Math.PI) / 180;
        const dx = px - d.start[0];
        const dy = py - d.start[1];
        const delta = d.axis === "column" ? dx * Math.cos(r) + dy * Math.sin(r) : -dx * Math.sin(r) + dy * Math.cos(r);
        store.previewPage(() => updateElements(d.base, [d.id], (t) => moveTableDivider(t as TableElement, d.axis, d.index, delta)));
      },
      () => store.endGesture()
    );
  };

  // Editing overlays ----------------------------------------------------
  const editing = editingId ? locate(page.elements, editingId) : null;
  let textOverlay: ReactNode = null;
  if (editing && editing.element.type === "text") {
    const el = editing.element;
    // the text sits inside the padding (Margem interna)
    const pad = el.padding ?? 0;
    textOverlay = (
      <TextEditor
        key={el.id}
        store={store}
        elementId={el.id}
        content={el}
        matrix={pad ? multiplyMatrix(worldMatrix(page, el.id)!, translate(pad, pad)) : worldMatrix(page, el.id)!}
        width={Math.max(0, el.width - 2 * pad)}
        height={Math.max(0, el.height - 2 * pad)}
        zoom={z}
        doc={doc}
        templateColors={templateColors}
        boxOptions={{ box: el.box, wrap: el.wrap }}
        scale={editingScale}
        onChange={(content: TextContent, pasted?: boolean) =>
          store.commitPage(
            (p) =>
              updateElements(p, [el.id], (cur) => {
                const next = { ...cur, paragraphs: content.paragraphs } as Extract<Element, { type: "text" }>;
                // a long text pasted doesn't make the box run off the page
                return pasted ? limitTextWidth(next, W, { fonts: resources.provider, values }) : next;
              }),
            { coalesce: `text:${el.id}` }
          )
        }
        onDone={() => store.set({ editingId: null })}
      />
    );
  } else if (editing && editing.element.type === "table" && tableCell?.tableId === editing.element.id) {
    const table = editing.element;
    const t = tables.get(table.id);
    const cell = cellAt(table, tableCell.range.row1, tableCell.range.col1);
    if (t) {
      const pad = cell.padding ?? table.padding;
      const x = t.layout.columnX[cell.col];
      const y = t.layout.rowY[cell.row];
      const w = t.layout.columnX[cell.col + cell.colSpan] - x;
      const h = t.layout.rowY[cell.row + cell.rowSpan] - y;
      const content: TextContent = cell.content ?? {
        style: table.style,
        verticalAlign: "top",
        paragraphs: [{ runs: [], align: "left", indentFirstLine: 0, indentLeft: 0, lineHeight: 1.2, spaceAfter: 0 }],
      };
      textOverlay = (
        <TextEditor
          key={`${table.id}:${cell.row}:${cell.col}`}
          store={store}
          elementId={table.id}
          content={content}
          matrix={multiplyMatrix(worldMatrix(page, table.id)!, translate(x + pad, y + pad))}
          width={Math.max(4, w - 2 * pad)}
          height={Math.max(4, h - 2 * pad)}
          zoom={z}
          doc={doc}
          templateColors={templateColors}
          onChange={(next: TextContent) =>
            store.commitPage(
              (p) => updateElements(p, [table.id], (cur) => updateCell(cur as TableElement, cell.row, cell.col, (c) => ({ ...c, content: next }))),
              { coalesce: `cell:${table.id}:${cell.row}:${cell.col}` }
            )
          }
          onDone={() => store.set({ editingId: null })}
        />
      );
    }
  }

  // Overlays ------------------------------------------------------------
  const hs = 8 / z;
  const single = selection.length === 1 ? locate(page.elements, selection[0]) : null;
  const singleEl = single?.element ?? null;
  const singleLocked = Boolean(single && (single.element.locked || single.parents.some((g) => g.locked)));
  const singleMatrix = singleEl ? worldMatrix(page, singleEl.id) : null;

  // a selected text shows the format bar right away (whole text); editing
  // it (double click) switches the bar to the selected stretch. Hidden while
  // the element is moved, resized or rotated; back on release.
  if (!textOverlay && !editingId && !dragging && singleEl?.type === "text" && singleMatrix && !singleLocked) {
    const el = singleEl;
    textOverlay = (
      <ElementFormatBar
        content={el}
        doc={doc}
        templateColors={templateColors}
        {...barPosition(singleMatrix, el.width, el.height, z)}
        onChange={(fn, key) =>
          store.commitPage((p) => updateElements(p, [el.id], (cur) => fn(cur as TextElement) as Element), key ? { coalesce: `bar:${key}:${el.id}` } : {})
        }
      />
    );
  }
  const multiBox =
    selection.length > 1 ? unionRects(selection.map((id) => pageBounds(page, id)).filter((b): b is Rect => b !== null)) : null;

  const hidden = editing ? editing.element.id : null;
  const hideTableCellText = editing?.element.type === "table" ? null : hidden;

  return (
    <div ref={scrollRef} data-canvas-scroll className="relative min-h-0 flex-1 overflow-auto bg-ink-100" onPointerDown={(e) => e.target === e.currentTarget && onBackgroundDown(e)}>
      <div className="relative" style={{ width: W * z + 2 * PAD, height: H * z + 2 * PAD }} onPointerDown={(e) => e.target === e.currentTarget && onBackgroundDown(e)}>
        <div className="absolute shadow-[0_2px_12px_rgba(35,36,38,0.18)]" style={{ left: PAD, top: PAD, width: W * z, height: H * z }}>
          <svg
            ref={svgRef}
            width={W * z}
            height={H * z}
            viewBox={`0 0 ${W} ${H}`}
            className="block touch-none select-none"
            onPointerDown={onBackgroundDown}
            onDoubleClick={onDoubleClick}
          >
            {pageLayout && <PageDrawing layout={pageLayout} hidden={hideTableCellText} />}

            {/* digital signature area: the stamp (hatched) and its safety margin (dashed) */}
            {signature.length > 0 && (
              <g pointerEvents="none">
                <defs>
                  <pattern id="signature-hatch" width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width={6} height={6} fill="rgba(217,119,6,0.10)" />
                    <line x1={0} y1={0} x2={0} y2={6} stroke="rgba(217,119,6,0.45)" strokeWidth={1.5} />
                  </pattern>
                </defs>
                {signature.map((zone) => (
                  <g key={zone.key}>
                    <title>Assinatura digital: a plataforma de assinatura carimba este texto aqui em todo certificado. O tracejado é a margem segura.</title>
                    <rect {...zone.safe} fill="rgba(217,119,6,0.04)" stroke="#d97706" strokeWidth={1 / z} strokeDasharray={`${5 / z} ${3 / z}`} />
                    <rect {...zone.stamp} fill="url(#signature-hatch)" />
                    <text
                      x={zone.stamp.x + zone.stamp.width / 2}
                      y={zone.stamp.y + zone.stamp.height / 2}
                      transform={zone.key === "side" ? `rotate(-90 ${zone.stamp.x + zone.stamp.width / 2} ${zone.stamp.y + zone.stamp.height / 2})` : undefined}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={Math.min(12, Math.max(7, 10 / z))}
                      fontFamily="system-ui, sans-serif"
                      fontWeight={600}
                      fill="#b45309"
                    >
                      Assinatura digital
                    </text>
                  </g>
                ))}
              </g>
            )}

            {/* hit areas, back to front */}
            {page.elements.map((el) =>
              el.hidden ? null : (
                <polygon
                  key={el.id}
                  points={corners(worldOf([1, 0, 0, 1, 0, 0], el), hitBox(el, tableHeights))}
                  fill="transparent"
                  // locked: clicks go through it (to what is behind, or the page: a drag selects)
                  pointerEvents={el.locked ? "none" : undefined}
                  className="cursor-move"
                  onPointerDown={(e) => onElementDown(e, el)}
                />
              )
            )}

            {/* overflow warnings */}
            {[...overflowIds].map((id) => {
              const m = worldMatrix(page, id);
              const f = locate(page.elements, id);
              if (!m || !f) return null;
              return <polygon key={`w-${id}`} points={corners(m, { x: 0, y: 0, width: f.element.width, height: f.element.height })} fill="rgba(220,38,38,0.06)" stroke="#dc2626" strokeDasharray="4 3" strokeWidth={1.2 / z} pointerEvents="none" />;
            })}

            {/* items the signature would cover (red: on the stamp; amber: in the margin) */}
            {signatureHits.map(({ element, onStamp }) => {
              const b = pageBounds(page, element.id);
              if (!b) return null;
              const color = onStamp ? "#dc2626" : "#d97706";
              return <rect key={`sig-${element.id}`} {...b} fill={onStamp ? "rgba(220,38,38,0.06)" : "none"} stroke={color} strokeDasharray={`${4 / z} ${3 / z}`} strokeWidth={1.2 / z} pointerEvents="none" />;
            })}

            {/* selection outlines */}
            {selection.map((id) => {
              const m = worldMatrix(page, id);
              const f = locate(page.elements, id);
              if (!m || !f) return null;
              return <polygon key={`s-${id}`} points={corners(m, hitBox(f.element, tableHeights))} fill="none" stroke="#22857e" strokeWidth={1.5 / z} pointerEvents="none" />;
            })}
            {multiBox && <rect x={multiBox.x} y={multiBox.y} width={multiBox.width} height={multiBox.height} fill="none" stroke="#22857e" strokeDasharray={`${4 / z} ${3 / z}`} strokeWidth={1 / z} pointerEvents="none" />}

            {/* table: selected cells, dividers and move grip */}
            {singleEl?.type === "table" && singleMatrix && tables.get(singleEl.id) && (
              <TableOverlay
                table={singleEl}
                matrix={singleMatrix}
                layout={tables.get(singleEl.id)!.layout}
                range={tableCell?.tableId === singleEl.id ? tableCell.range : null}
                zoom={z}
                locked={singleLocked}
                onDivider={(e, axis, index) => startDivider(e, singleEl.id, axis, index)}
                onGrip={(e) => startMove(e, [singleEl.id], null)}
              />
            )}

            {/* handles */}
            {singleEl && singleMatrix && !singleLocked && !editingId && singleEl.type === "line" && (
              <>
                {(["from", "to"] as const).map((end) => {
                  const [x, y] = apply(singleMatrix, singleEl[end].x, singleEl[end].y);
                  return <circle key={end} cx={x} cy={y} r={hs / 1.6} fill="#fff" stroke="#22857e" strokeWidth={1.5 / z} className="cursor-crosshair" onPointerDown={(e) => startLineEnd(e, singleEl.id, end)} />;
                })}
              </>
            )}
            {singleEl && singleMatrix && !singleLocked && !editingId && singleEl.type !== "line" && (
              <>
                {HANDLES.map((h) => {
                    const box = hitBox(singleEl, tableHeights);
                    const [x, y] = apply(singleMatrix, box.x + HANDLE_POS[h][0] * box.width, box.y + HANDLE_POS[h][1] * box.height);
                    return (
                      <rect
                        key={h}
                        x={x - hs / 2}
                        y={y - hs / 2}
                        width={hs}
                        height={hs}
                        rx={1.5 / z}
                        fill="#fff"
                        stroke="#22857e"
                        strokeWidth={1.5 / z}
                        style={{ cursor: CURSORS[h] }}
                        onPointerDown={(e) => startResize(e, singleEl, h)}
                      />
                    );
                  })}
                {(() => {
                  // below the box: above it sits the text format bar
                  const bottom = singleEl.type === "group" ? singleEl.height : hitBox(singleEl, tableHeights).y + hitBox(singleEl, tableHeights).height;
                  const [tx, ty] = apply(singleMatrix, singleEl.width / 2, bottom);
                  const [rx, ry] = apply(singleMatrix, singleEl.width / 2, bottom + 22 / z);
                  return (
                    <>
                      <line x1={tx} y1={ty} x2={rx} y2={ry} stroke="#22857e" strokeWidth={1 / z} pointerEvents="none" />
                      <circle cx={rx} cy={ry} r={hs / 1.6} fill="#fff" stroke="#22857e" strokeWidth={1.5 / z} className="cursor-grab" onPointerDown={(e) => startRotate(e, singleEl)}>
                        <title>Girar (Shift: de 15 em 15°)</title>
                      </circle>
                    </>
                  );
                })()}
              </>
            )}

            {/* guides and marquee */}
            {guides.x.map((x) => (
              <line key={`gx${x}`} x1={x} y1={0} x2={x} y2={H} stroke="#e11d48" strokeWidth={1 / z} pointerEvents="none" />
            ))}
            {guides.y.map((y) => (
              <line key={`gy${y}`} x1={0} y1={y} x2={W} y2={y} stroke="#e11d48" strokeWidth={1 / z} pointerEvents="none" />
            ))}
            {marquee && <rect x={marquee.x} y={marquee.y} width={marquee.width} height={marquee.height} fill="rgba(47,163,154,0.08)" stroke="#2fa39a" strokeWidth={1 / z} pointerEvents="none" />}
          </svg>
          {textOverlay}
        </div>
      </div>
    </div>
  );
}

function worldOf(parent: Matrix, el: Element): Matrix {
  // same as the engine's elementMatrix (box at x/y, rotated around its center)
  let m = multiplyMatrix(parent, translate(el.x, el.y));
  if (el.rotation % 360 !== 0) {
    const r = (el.rotation * Math.PI) / 180;
    const cx = el.width / 2;
    const cy = el.height / 2;
    m = multiplyMatrix(m, multiplyMatrix(translate(cx, cy), multiplyMatrix([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0], translate(-cx, -cy))));
  }
  return m;
}

function TableOverlay({
  table,
  matrix,
  layout,
  range,
  zoom,
  locked,
  onDivider,
  onGrip,
}: {
  table: TableElement;
  matrix: Matrix;
  layout: ReturnType<typeof layoutTable>;
  range: { row1: number; col1: number; row2: number; col2: number } | null;
  zoom: number;
  locked: boolean;
  onDivider: (e: ReactPointerEvent, axis: "column" | "row", index: number) => void;
  onGrip: (e: ReactPointerEvent) => void;
}) {
  const t = `matrix(${matrix.join(" ")})`;
  const w = layout.columnX[layout.columnX.length - 1];
  const h = layout.height;
  const grab = 6 / zoom;
  return (
    <g transform={t}>
      {range && (
        <rect
          x={layout.columnX[range.col1]}
          y={layout.rowY[range.row1]}
          width={layout.columnX[range.col2 + 1] - layout.columnX[range.col1]}
          height={layout.rowY[range.row2 + 1] - layout.rowY[range.row1]}
          fill="rgba(47,163,154,0.15)"
          stroke="#22857e"
          strokeWidth={1.5 / zoom}
          pointerEvents="none"
        />
      )}
      {!locked &&
        table.columns.map((_, i) => (
          <rect key={`c${i}`} x={layout.columnX[i + 1] - grab / 2} y={0} width={grab} height={h} fill="transparent" className="cursor-col-resize" onPointerDown={(e) => onDivider(e, "column", i)} />
        ))}
      {!locked &&
        table.rows.map((_, i) => (
          <rect key={`r${i}`} x={0} y={layout.rowY[i + 1] - grab / 2} width={w} height={grab} fill="transparent" className="cursor-row-resize" onPointerDown={(e) => onDivider(e, "row", i)} />
        ))}
      {!locked && (
        <g
          className="cursor-move"
          onPointerDown={(e) => {
            e.stopPropagation();
            onGrip(e);
          }}
        >
          <rect x={-16 / zoom} y={-16 / zoom} width={14 / zoom} height={14 / zoom} rx={3 / zoom} fill="#22857e" />
          <path
            d={`M${-13 / zoom} ${-9 / zoom}h${8 / zoom}M${-9 / zoom} ${-13 / zoom}v${8 / zoom}`}
            stroke="#fff"
            strokeWidth={1.5 / zoom}
            pointerEvents="none"
          />
          <title>Arraste para mover a tabela</title>
        </g>
      )}
    </g>
  );
}
