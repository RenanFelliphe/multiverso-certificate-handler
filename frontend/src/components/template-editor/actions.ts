// Editor actions shared by the toolbar, the layers panel and the keyboard
// shortcuts (design §8, §15; T5–T8). Each one is a single undo step.

import {
  LIMITS,
  PAGE_SIZES,
  alignChildren,
  alignElements,
  cloneWithNewIds,
  distributeChildren,
  distributeElements,
  duplicateElements,
  fitImage,
  fitTextFrame,
  groupElements,
  locate,
  moveElements,
  pageBounds,
  pageDimensions,
  removeElements,
  reorderElements,
  stackChildren,
  stackElements,
  syncTableBox,
  ungroupElement,
  updateElements,
  wrapContent,
  type AlignMode,
  type CustomVariable,
  type Element,
  type Page,
  type ReorderMode,
  type StackAxis,
  type TableElement,
  type TemplateDocument,
  type TextBox,
  type TextContent,
  type TextContext,
} from "@certificados/template-engine";
import type { AssetView } from "@/lib/templates";
import { resources } from "./resources";
import { newId, type EditorStore } from "./store";
import { displayValues } from "./useLayout";

/** Changes the paper size of every page; warns about items left outside it. */
export function setPageSize(store: EditorStore, pageSize: TemplateDocument["pageSize"]) {
  const doc = store.getState().doc;
  if (pageSize === doc.pageSize) return;
  const next = { ...doc, pageSize };
  store.commit(next);
  const { width, height } = PAGE_SIZES[pageSize];
  const outside = next.pages.reduce(
    (n, p) =>
      n +
      p.elements.filter((el) => {
        const b = pageBounds(p, el.id);
        return b && (b.x < -0.5 || b.y < -0.5 || b.x + b.width > width + 0.5 || b.y + b.height > height + 0.5);
      }).length,
    0
  );
  if (outside) store.notify(`${outside} item(ns) ficaram fora da página com a nova orientação.`);
}

/** Background of the current page (null removes it). */
export function setPageBackground(store: EditorStore, background: Page["background"]) {
  store.commitPage((p) => ({ ...p, background }));
}

/** A new background from the picker: keeps the current fit, else PDF stretches and images cover. */
export function pickPageBackground(store: EditorStore, asset: AssetView) {
  const fit = store.page.background?.fit ?? (asset.kind === "pdf_background" ? "stretch" : "cover");
  setPageBackground(store, { assetId: asset.id, fit });
  if (asset.lowResolution && asset.kind !== "pdf_background") store.notify("Resolução baixa para fundo: o recomendado é 3508 × 2480 px (300 dpi).");
}

export const DEFAULT_STYLE = { fontFamily: "Montserrat", fontSize: 18, color: "#333333", bold: false, italic: false, underline: false, strike: false };
const PARAGRAPH = { align: "left" as const, indentFirstLine: 0, indentLeft: 0, lineHeight: 1.2, spaceAfter: 0 };

const common = (name: string, x: number, y: number, width: number, height: number) => ({
  id: newId(),
  name,
  x,
  y,
  width,
  height,
  rotation: 0,
  opacity: 1,
  hidden: false,
  locked: false,
});

function countElements(elements: Element[]): number {
  return elements.reduce((n, el) => n + 1 + (el.type === "group" ? countElements(el.children) : 0), 0);
}

/** Adds an element at the center of the page, in front, and selects it. */
export function addElement(store: EditorStore, make: (center: { x: number; y: number }) => Element) {
  const { doc } = store.getState();
  const page = store.page;
  if (countElements(page.elements) >= LIMITS.elementsPerPage) {
    store.notify(`Esta página já tem ${LIMITS.elementsPerPage} elementos (o limite).`);
    return;
  }
  const { width, height } = pageDimensions(doc);
  const el = make({ x: width / 2, y: height / 2 });
  store.commitPage((p) => ({ ...p, elements: [...p.elements, el] }), { selection: [el.id] });
  return el;
}

export const makeText = (c: { x: number; y: number }): Element => ({
  // no name: the layers show the text's content until it is renamed there
  ...common("", c.x - 150, c.y - 20, 300, 40),
  type: "text",
  style: { ...DEFAULT_STYLE },
  verticalAlign: "top",
  // new texts: variable box (takes the text's size, fitted when committed —
  // see fitTextBoxes); made fixed, it breaks lines by character
  box: "auto",
  wrap: "char",
  paragraphs: [{ ...PARAGRAPH, align: "center", runs: [{ text: "Texto" }] }],
});

/**
 * A box resized by hand (handles, width/height fields), as in Figma: a
 * text changing only the width keeps the height automatic (the text wraps
 * at the new width); changing the height fixes the size. A group that
 * wrapped its items gets a fixed size. Other elements unchanged.
 */
export const fixBox = (el: Element, widthOnly = false): Element => {
  if (el.type === "group") return el.box === "auto" ? { ...el, box: "fixed" } : el;
  if (el.type !== "text" || el.box === "fixed") return el;
  return { ...el, box: widthOnly ? "autoHeight" : "fixed" };
};

type TextEl = Extract<Element, { type: "text" }>;

/**
 * A width-automatic text wider than the page (a long text pasted, or a box
 * switched to automatic width) doesn't run off: it takes the page's width
 * and grows in height instead, wrapping (automatic height), from the left
 * edge of the page (nested in a rotated group, the page width is approximate).
 */
export function limitTextWidth(el: TextEl, pageWidth: number, ctx: TextContext): TextEl {
  if (el.box !== "auto") return el;
  const frame = fitTextFrame(el, ctx);
  if (!frame || frame.width <= pageWidth) return el;
  // as wide as the page: it starts at the page's left edge
  return { ...el, box: "autoHeight", width: pageWidth, x: 0 };
}

/**
 * Switches a text box's sizing mode. Automatic width runs the page-width
 * limit; the other two keep the current size (automatic height then
 * adjusts only the height). Variable font size needs a fixed box.
 */
export function withTextBox(el: TextEl, box: TextBox, pageWidth: number, ctx: TextContext): TextEl {
  const next: TextEl = { ...el, box, fitText: box === "fixed" ? el.fitText : false };
  return box === "auto" ? limitTextWidth(next, pageWidth, ctx) : next;
}

export const makeLine = (c: { x: number; y: number }): Element => ({
  ...common("Linha", c.x - 100, c.y, 200, 0),
  type: "line",
  from: { x: 0, y: 0 },
  to: { x: 200, y: 0 },
  stroke: { color: "#333333", opacity: 1, width: 1, style: "solid" },
});

export const makeEllipse = (circle: boolean) => (c: { x: number; y: number }): Element => ({
  ...common(circle ? "Círculo" : "Elipse", c.x - (circle ? 50 : 80), c.y - 50, circle ? 100 : 160, 100),
  type: "ellipse",
  fill: { color: "#ade1da", opacity: 1 },
  stroke: null,
});

export const makePolygon = (sides: number) => (c: { x: number; y: number }): Element => ({
  ...common(sides === 3 ? "Triângulo" : sides === 4 ? "Quadrado" : `Polígono (${sides} lados)`, c.x - 50, c.y - 50, 100, 100),
  type: "polygon",
  sides,
  keepAspect: true,
  fill: { color: "#c4de8b", opacity: 1 },
  stroke: null,
});

export const makeTable = (rows: number, cols: number) => (c: { x: number; y: number }): Element => {
  const colWidth = Math.max(30, Math.min(120, 480 / cols));
  const table: TableElement = {
    ...common("Tabela", 0, 0, 0, 0),
    type: "table",
    columns: Array.from({ length: cols }, () => colWidth),
    rows: Array.from({ length: rows }, () => 22),
    cells: [],
    padding: 4,
    border: { color: "#79797b", opacity: 1, width: 0.75, style: "solid" },
    style: { ...DEFAULT_STYLE, fontSize: 10 },
  };
  const sized = syncTableBox(table);
  return { ...sized, x: c.x - sized.width / 2, y: c.y - sized.height / 2 };
};

/** Image with its natural proportion, up to 200 pt. */
export const makeImage = (asset: AssetView) => (c: { x: number; y: number }): Element => {
  const ratio = asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 1;
  const width = ratio >= 1 ? 200 : 200 * ratio;
  const height = ratio >= 1 ? 200 / ratio : 200;
  return { ...common(asset.originalName?.replace(/\.[^.]+$/, "") || "Imagem", c.x - width / 2, c.y - height / 2, width, height), type: "image", assetId: asset.id, fit: "contain", keepAspect: true };
};

/** Height the logos inserted together share (pt), and the gap between them. */
const ROW_HEIGHT = 60;
const ROW_GAP = 24;

/**
 * Several images at once (the logo library's selection): side by side in a
 * row centered on the page, all the same height (each at most 200 pt wide),
 * shrunk together if the row is wider than the page. One undo step; they
 * end up selected, to be moved together.
 */
export function addImages(store: EditorStore, assets: { asset: AssetView; name: string }[]) {
  if (assets.length === 0) return;
  const page = store.page;
  const room = LIMITS.elementsPerPage - countElements(page.elements);
  if (room <= 0) return store.notify(`Esta página já tem ${LIMITS.elementsPerPage} elementos (o limite).`);
  const list = assets.slice(0, room);
  const { width: W, height: H } = pageDimensions(store.getState().doc);
  const sizes = list.map(({ asset }) => {
    const ratio = asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 1;
    const w = Math.min(200, ROW_HEIGHT * ratio);
    return { w, h: w / ratio };
  });
  const total = sizes.reduce((sum, s) => sum + s.w, 0) + ROW_GAP * (list.length - 1);
  const scale = Math.min(1, (W * 0.9) / total);
  let x = (W - total * scale) / 2;
  const elements: Element[] = list.map(({ asset, name }, i) => {
    const w = sizes[i].w * scale;
    const h = sizes[i].h * scale;
    const el: Element = { ...common(name || "Imagem", x, H / 2 - h / 2, w, h), type: "image", assetId: asset.id, fit: "contain", keepAspect: true };
    x += w + ROW_GAP * scale;
    return el;
  });
  store.commitPage((p) => ({ ...p, elements: [...p.elements, ...elements] }), { selection: elements.map((el) => el.id) });
  if (list.length < assets.length) store.notify(`${assets.length - list.length} logo(s) não entraram: a página chegou a ${LIMITS.elementsPerPage} elementos.`);
}

// ---------------------------------------------------------------------

export function deleteSelection(store: EditorStore) {
  const { selection } = store.getState();
  if (selection.length === 0) return;
  const locked = selection.filter((id) => locate(store.page.elements, id)?.element.locked);
  const ids = selection.filter((id) => !locked.includes(id));
  if (locked.length) store.notify(`${locked.length} item(ns) bloqueado(s) não foram apagados`);
  if (ids.length) store.commitPage((p) => removeElements(p, ids), { selection: [] });
}

export function duplicateSelection(store: EditorStore) {
  const { selection } = store.getState();
  if (selection.length === 0) return;
  const result = duplicateElements(store.page, selection, () => newId());
  store.commitPage(() => result.page, { selection: result.newIds });
}

export function groupSelection(store: EditorStore) {
  const { selection } = store.getState();
  if (selection.length < 2) return;
  const id = newId("grupo");
  const page = groupElements(store.page, selection, id);
  if (!page) {
    store.notify("Só dá para agrupar itens do mesmo nível (todos na página ou todos no mesmo grupo).");
    return;
  }
  store.commitPage(() => page, { selection: [id] });
}

export function ungroupSelection(store: EditorStore) {
  const { selection } = store.getState();
  let page = store.page;
  const next: string[] = [];
  for (const id of selection) {
    const result = ungroupElement(page, id);
    if (result) {
      page = result.page;
      next.push(...result.childIds);
    } else {
      next.push(id);
    }
  }
  if (page !== store.page) store.commitPage(() => page, { selection: next });
}

export function alignSelection(store: EditorStore, mode: AlignMode) {
  const { selection, doc } = store.getState();
  if (selection.length === 0) return;
  const result = alignElements(doc, store.page, selection, mode);
  store.commitPage(() => result.page);
  if (result.ignored) store.notify(`${result.ignored} item(ns) bloqueado(s) não se moveram`);
}

export function distributeSelection(store: EditorStore, axis: "horizontal" | "vertical") {
  const { selection } = store.getState();
  if (selection.length < 3) {
    store.notify("Distribuir precisa de 3 ou mais itens selecionados.");
    return;
  }
  const result = distributeElements(store.page, selection, axis);
  store.commitPage(() => result.page);
  if (result.ignored) store.notify(`${result.ignored} item(ns) bloqueado(s) ficaram de fora`);
}

/** The selected items side by side (horizontal) or stacked (vertical), `gap` pt apart, without grouping them. */
export function stackSelection(store: EditorStore, axis: StackAxis, gap: number) {
  const { selection } = store.getState();
  if (selection.length < 2) return;
  const result = stackElements(store.page, selection, axis, gap);
  store.commitPage(() => result.page, { coalesce: `gap:${selection.join(",")}` });
  if (result.ignored) store.notify(`${result.ignored} item(ns) bloqueado(s) não se moveram`);
}

// ---------------------------------------------------------------------
// Group editor: its items aligned and spaced inside it (one undo step
// each; a group that wraps its items then follows them)
// ---------------------------------------------------------------------

/** The selected group, when the selection is exactly one group. */
function selectedGroup(store: EditorStore): string | null {
  const { selection } = store.getState();
  if (selection.length !== 1) return null;
  const found = locate(store.page.elements, selection[0]);
  return found?.element.type === "group" ? found.element.id : null;
}

const lockedNote = (store: EditorStore, ignored: number) => ignored && store.notify(`${ignored} item(ns) bloqueado(s) não se moveram`);

export function alignInGroup(store: EditorStore, mode: AlignMode) {
  const id = selectedGroup(store);
  if (!id) return;
  const result = alignChildren(store.page, id, mode);
  store.commitPage(() => result.page);
  lockedNote(store, result.ignored);
}

/** Items side by side (horizontal) or stacked (vertical), `gap` pt apart. */
export function stackInGroup(store: EditorStore, axis: StackAxis, gap: number) {
  const id = selectedGroup(store);
  if (!id) return;
  const result = stackChildren(store.page, id, axis, gap);
  store.commitPage(() => result.page, { coalesce: `gap:${id}` });
  lockedNote(store, result.ignored);
}

export function distributeInGroup(store: EditorStore, axis: StackAxis) {
  const id = selectedGroup(store);
  if (!id) return;
  const result = distributeChildren(store.page, id, axis);
  store.commitPage(() => result.page);
}

/**
 * Ajustar caixa: the box wraps its content once — a text its text, a
 * group its items (plus the padding), an image the picture itself (with
 * "caber", the empty bands go). The box stays in its mode: later changes
 * don't follow.
 */
export function wrapToContent(store: EditorStore, id: string, ctx: TextContext) {
  store.commitPage((p) =>
    updateElements(p, [id], (el) => {
      if (el.type === "image") return wrapImage(el) ?? el;
      return wrapContent(el, ctx) ?? el;
    })
  );
}

type ImageEl = Extract<Element, { type: "image" }>;

/** An image box shrunk to the picture shown with "caber" (same center); null when it already fits. */
export function wrapImage(el: ImageEl): ImageEl | null {
  const view = resources.asset(el.assetId)?.view;
  if (el.fit !== "contain" || !view || !(view.width > 0 && view.height > 0)) return null;
  const rect = fitImage("contain", view, { x: 0, y: 0, width: el.width, height: el.height });
  if (Math.abs(rect.width - el.width) < 0.01 && Math.abs(rect.height - el.height) < 0.01) return null;
  // centered in the box: the center stays, so the rotation doesn't move it
  return { ...el, x: el.x + rect.x, y: el.y + rect.y, width: rect.width, height: rect.height };
}

export function reorderSelection(store: EditorStore, mode: ReorderMode) {
  const { selection } = store.getState();
  if (selection.length) store.commitPage((p) => reorderElements(p, selection, mode));
}

export function nudgeSelection(store: EditorStore, dx: number, dy: number) {
  const { selection } = store.getState();
  if (!selection.length) return;
  const result = moveElements(store.page, selection, dx, dy);
  store.commitPage(() => result.page, { coalesce: `nudge:${selection.join(",")}` });
  if (result.ignored) store.notify(`${result.ignored} item(ns) bloqueado(s) não se moveram`);
}

export function toggleFlag(store: EditorStore, id: string, flag: "hidden" | "locked") {
  store.commitPage((p) => updateElements(p, [id], (el) => ({ ...el, [flag]: !el[flag] })));
}

// ---------------------------------------------------------------------
// Clipboard (also between templates and tabs): the elements plus the
// custom variables their texts use, as JSON with a marker.
// ---------------------------------------------------------------------

const MARKER = "multiverso-template-elements";

interface ClipboardPayload {
  kind: typeof MARKER;
  elements: Element[];
  variables: CustomVariable[];
}

export function copyPayload(store: EditorStore): string | null {
  const { selection, doc } = store.getState();
  const elements = selection.map((id) => locate(store.page.elements, id)?.element).filter((el): el is Element => Boolean(el));
  if (!elements.length) return null;
  const json = JSON.stringify(elements);
  const variables = doc.variables.filter((v) => json.includes(`"variable":"${v.name}"`));
  return JSON.stringify({ kind: MARKER, elements, variables } satisfies ClipboardPayload);
}

export function pastePayload(store: EditorStore, text: string): boolean {
  let payload: ClipboardPayload;
  try {
    payload = JSON.parse(text);
  } catch {
    return false;
  }
  if (payload?.kind !== MARKER || !Array.isArray(payload.elements)) return false;
  const { doc } = store.getState();
  const known = new Set(doc.variables.map((v) => v.name));
  const missing = (payload.variables ?? []).filter((v) => !known.has(v.name));
  const copies = payload.elements.map((el) => {
    const copy = cloneWithNewIds(el, () => newId());
    return { ...copy, x: copy.x + 10, y: copy.y + 10 } as Element;
  });
  const pageIndex = store.getState().pageIndex;
  const next: TemplateDocument = {
    ...doc,
    variables: [...doc.variables, ...missing],
    pages: doc.pages.map((p: Page, i) => (i === pageIndex ? { ...p, elements: [...p.elements, ...copies] } : p)),
  };
  store.commit(next, { selection: copies.map((c) => c.id) });
  if (missing.length) store.notify(`Variáveis trazidas junto: ${missing.map((v) => `{${v.name}}`).join(", ")}`);
  return true;
}

/**
 * Text pasted on the page (clipboard.ts): a new text element, centered,
 * with the content's look; no wider than the page.
 */
export function pasteText(store: EditorStore, content: TextContent) {
  const { doc } = store.getState();
  const { width } = pageDimensions(doc);
  addElement(store, (c) => {
    const el = { ...makeText(c), style: content.style, verticalAlign: content.verticalAlign, paragraphs: content.paragraphs } as TextEl;
    return limitTextWidth(el, width, { fonts: resources.provider, values: displayValues(doc) });
  });
}
