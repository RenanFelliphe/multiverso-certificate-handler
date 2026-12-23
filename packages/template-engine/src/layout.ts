// layout.ts
// Document → draw list. Walks the pages and their elements (groups and
// rotation accumulate in the matrix, opacity multiplies) and asks each
// element type for its operations.

import type { ClipShape, DocumentLayout, DrawOp, LayoutWarning, LineOp, PageLayout, TextOp, WarningCode } from './drawList';
import { reframeGroup, unionRects } from './editing';
import type { FontProvider } from './fonts';
import {
  IDENTITY,
  apply,
  boundingBox,
  clean,
  cleanMatrix,
  cornerRadius,
  elementMatrix,
  fitImage,
  multiply,
  polygonPoints,
  rotate,
  type Matrix,
  type Rect,
} from './geometry';
import type { BoxLook, Element, GroupElement, Page, TemplateDocument, TextBox, TextElement } from './schema';
import { pageDimensions } from './schema';
import { layoutTable } from './table';
import { layoutText, type TextContext, type TextLayout } from './text';

export interface AssetInfo {
  /** Natural size (pixels for images, points for a PDF background): only the proportion matters. */
  width: number;
  height: number;
}

export interface LayoutOptions {
  fonts: FontProvider;
  /** Final variable values (see resolveVariables). */
  values: Record<string, string>;
  /** Natural size of each asset used; missing = warning and not drawn. */
  assets: Record<string, AssetInfo> | ((assetId: string) => AssetInfo | null);
}

const TYPE_LABELS: Record<Element['type'], string> = {
  text: 'texto',
  image: 'imagem',
  line: 'linha',
  ellipse: 'elipse',
  polygon: 'polígono',
  table: 'tabela',
  group: 'grupo',
};

export function layoutDocument(doc: TemplateDocument, options: LayoutOptions): DocumentLayout {
  const { width, height } = pageDimensions(doc);
  const assetOf = typeof options.assets === 'function' ? options.assets : (id: string) => (options.assets as Record<string, AssetInfo>)[id] ?? null;
  const ctx = { fonts: options.fonts, values: options.values };
  const warnings: LayoutWarning[] = [];

  const pages: PageLayout[] = doc.pages.map((page, pageIndex) => {
    const ops: DrawOp[] = [];
    const warn = (el: { id: string; name: string; type?: Element['type'] }, code: WarningCode, message: string) => {
      warnings.push({ elementId: el.id, elementName: el.name || (el.type ? TYPE_LABELS[el.type] : 'página'), pageIndex, code, message });
    };

    drawBackground(page, width, height, assetOf, ops, warn);

    const visit = (elements: Element[], parent: Matrix, parentOpacity: number, clips: ClipShape[]) => {
      for (const el of elements) {
        if (el.hidden) continue;
        const matrix = cleanMatrix(elementMatrix(parent, el));
        const opacity = parentOpacity * el.opacity;
        const withClips = (op: DrawOp, list: ClipShape[]): DrawOp => (list.length ? { ...op, clips: list } : op);
        const push = (op: DrawOp, list = clips) => ops.push(withClips({ ...op, elementId: el.id, matrix, opacity }, list));
        // background and border of a text or group box; returns the clips for its content
        const decorate = (look: BoxLook, frame: Rect): ClipShape[] => {
          const radius = cornerRadius(look.radius, frame.width, frame.height);
          if (look.background || look.border) {
            push({ kind: 'rect', elementId: el.id, matrix, opacity, ...frame, ...(radius ? { radius } : {}), fill: look.background ?? null, stroke: look.border ?? null });
          }
          return look.clip ? [...clips, { id: el.id, matrix, ...frame, radius }] : clips;
        };

        switch (el.type) {
          case 'group': {
            const inner = decorate(el, groupFrame(el, ctx));
            visit(el.children, matrix, opacity, inner);
            break;
          }
          case 'text': {
            const laid = layoutTextElement(el, ctx);
            const inner = decorate(el, laid.box ?? { x: 0, y: 0, width: el.width, height: el.height });
            laid.ops.forEach((op) => push(op, inner));
            for (const issue of laid.issues) warn(el, issue.code, issue.message);
            break;
          }
          case 'table': {
            const laid = layoutTable(el, ctx);
            laid.ops.forEach((op) => push(op));
            for (const issue of laid.issues) warn(el, issue.code, issue.message);
            break;
          }
          case 'image': {
            const info = assetOf(el.assetId);
            if (!info) {
              warn(el, 'missing_asset', 'imagem não encontrada');
              break;
            }
            const box = { x: 0, y: 0, width: el.width, height: el.height };
            const rect = fitImage(el.fit, info, box);
            // mirrored around the box's center: the box (and its clip) stays where it is
            const sx = el.flipX ? -1 : 1;
            const sy = el.flipY ? -1 : 1;
            const flipped = sx === 1 && sy === 1 ? matrix : cleanMatrix(multiply(matrix, [sx, 0, 0, sy, sx === 1 ? 0 : el.width, sy === 1 ? 0 : el.height]));
            // rounded corners: the image is cut to the rounded box (which isn't mirrored)
            const radius = cornerRadius(el.radius, el.width, el.height);
            const own = radius ? [...clips, { id: el.id, matrix, ...box, radius }] : clips;
            ops.push(withClips({ kind: 'image', elementId: el.id, matrix: flipped, opacity, assetId: el.assetId, ...rect, clip: el.fit === 'cover' ? box : null }, own));
            break;
          }
          case 'line':
            push({ kind: 'line', elementId: el.id, matrix, opacity, x1: el.from.x, y1: el.from.y, x2: el.to.x, y2: el.to.y, stroke: el.stroke });
            break;
          case 'ellipse':
            if (!el.fill && !el.stroke) break;
            push({
              kind: 'ellipse',
              elementId: el.id,
              matrix,
              opacity,
              cx: el.width / 2,
              cy: el.height / 2,
              rx: el.width / 2,
              ry: el.height / 2,
              fill: el.fill,
              stroke: el.stroke,
            });
            break;
          case 'polygon': {
            if (!el.fill && !el.stroke) break;
            // a rectangle with rounded corners
            const radius = el.sides === 4 ? cornerRadius(el.radius, el.width, el.height) : 0;
            if (radius) {
              push({ kind: 'rect', elementId: el.id, matrix, opacity, x: 0, y: 0, width: el.width, height: el.height, radius, fill: el.fill, stroke: el.stroke });
              break;
            }
            push({ kind: 'polygon', elementId: el.id, matrix, opacity, points: polygonPoints(el.sides, el.width, el.height), fill: el.fill, stroke: el.stroke });
            break;
          }
        }
      }
    };
    visit(page.elements, IDENTITY, 1, []);
    return { width, height, ops };
  });

  return { pages, warnings };
}

function drawBackground(
  page: Page,
  width: number,
  height: number,
  assetOf: (id: string) => AssetInfo | null,
  ops: DrawOp[],
  warn: (el: { id: string; name: string }, code: WarningCode, message: string) => void
): void {
  if (!page.background) return;
  const info = assetOf(page.background.assetId);
  if (!info) {
    warn({ id: 'background', name: 'fundo da página' }, 'missing_asset', 'fundo da página não encontrado');
    return;
  }
  const box = { x: 0, y: 0, width, height };
  const rect = fitImage(page.background.fit, info, box);
  ops.push({
    kind: 'image',
    elementId: 'background',
    matrix: IDENTITY,
    opacity: 1,
    assetId: page.background.assetId,
    ...rect,
    clip: page.background.fit === 'cover' ? box : null,
  });
}

/** Asset ids the document draws (backgrounds and images). */
export function assetsUsed(doc: TemplateDocument): string[] {
  const ids = new Set<string>();
  const visit = (elements: Element[]) => {
    for (const el of elements) {
      if (el.type === 'image') ids.add(el.assetId);
      if (el.type === 'group') visit(el.children);
    }
  };
  for (const page of doc.pages) {
    if (page.background) ids.add(page.background.assetId);
    visit(page.elements);
  }
  return [...ids];
}

// ---------------------------------------------------------------------
// Auto text boxes (design §9.3)
// ---------------------------------------------------------------------

type Frame = Pick<TextElement, 'x' | 'y' | 'width' | 'height'>;

/**
 * A text element laid out in its box, the padding (Margem interna)
 * included: the text goes in the box minus the padding, and `box` is the
 * outer box (for an automatic box: the text's size plus the padding).
 * `box` overrides the element's sizing mode (to measure it another way).
 */
export function layoutTextElement(el: TextElement, ctx: TextContext, box: TextBox = el.box): TextLayout {
  const p = el.padding ?? 0;
  const fit = box === 'fixed' && Boolean(el.fitText);
  const laid = layoutText(el, Math.max(0, el.width - 2 * p), Math.max(0, el.height - 2 * p), { box, wrap: el.wrap, fit }, ctx);
  if (!p) return laid;
  const ops = laid.ops.map((op): TextOp | LineOp =>
    op.kind === 'text'
      ? { ...op, x: clean(op.x + p), y: clean(op.y + p) }
      : { ...op, x1: clean(op.x1 + p), x2: clean(op.x2 + p), y1: clean(op.y1 + p), y2: clean(op.y2 + p) }
  );
  const outer = laid.box && { x: laid.box.x, y: laid.box.y, width: clean(laid.box.width + 2 * p), height: clean(laid.box.height + 2 * p) };
  return { ...laid, ops, box: outer };
}

/**
 * The box an element occupies as drawn, in its own coordinates: an
 * automatic text's own size, a table's real height, an automatic group's
 * box around its items; otherwise its stored box.
 */
function drawnFrame(el: Element, ctx: TextContext): Rect {
  const stored = { x: 0, y: 0, width: el.width, height: el.height };
  if (el.type === 'text' && el.box !== 'fixed') return layoutTextElement(el, ctx).box ?? stored;
  if (el.type === 'table') return { ...stored, height: Math.max(el.height, layoutTable(el, ctx).height) };
  if (el.type === 'group') return groupFrame(el, ctx);
  return stored;
}

/**
 * The box of a group as drawn, in its own coordinates: when it wraps its
 * items (`box: auto`), the box around the visible items as they are laid
 * out (with the real values: a longer name widens it) plus the padding;
 * otherwise, or with no visible item, its stored box.
 */
export function groupFrame(group: GroupElement, ctx: TextContext): Rect {
  const stored = { x: 0, y: 0, width: group.width, height: group.height };
  if (group.box !== 'auto') return stored;
  const around = unionRects(group.children.filter((c) => !c.hidden).map((c) => boundingBox(elementMatrix(IDENTITY, c), drawnFrame(c, ctx))));
  if (!around) return stored;
  const p = group.padding ?? 0;
  return { x: clean(around.x - p), y: clean(around.y - p), width: clean(around.width + 2 * p), height: clean(around.height + 2 * p) };
}

/**
 * The box wrapping the content once (Ajustar caixa), as the element with
 * its new frame — it keeps its mode (a fixed box stays fixed). A text
 * keeps its width when its lines wrap (only the height follows), else
 * takes the text's width too, anchored by its alignment; a group wraps its
 * items plus the padding (its items stay on the page). Null when nothing
 * changes, or the text can't be measured or takes its size from the box.
 */
export function wrapContent(el: Element, ctx: TextContext): Element | null {
  if (el.type === 'group') {
    const next = reframeGroup(el, groupFrame({ ...el, box: 'auto' }, ctx));
    return sameFrame(next, el) ? null : next;
  }
  if (el.type !== 'text' || el.fitText) return null;
  const wide = layoutTextElement(el, ctx, 'auto').box;
  if (!wide) return null;
  // one line per paragraph fits in the current width: shrink to the text; else keep the width
  const box: TextBox = wide.width <= el.width + 0.01 ? 'auto' : 'autoHeight';
  const frame = fitTextFrame({ ...el, box }, ctx);
  return frame && !sameFrame(frame, el) ? { ...el, ...frame } : null;
}

/**
 * Frame an auto text box takes for these values (in its parent's
 * coordinates): the text's own size, with the anchor (alignment) where it
 * was — rotation included. Null when the text can't be measured (font not
 * loaded) or the box is fixed.
 */
export function fitTextFrame(el: TextElement, ctx: TextContext): Frame | null {
  if (el.box === 'fixed') return null;
  const laid = layoutTextElement(el, ctx);
  if (!laid.box) return null;
  const { x: bx, y: by, width, height } = laid.box;
  // the new center, from the old one (the box rotates around its center)
  const [dx, dy] = apply(rotate(el.rotation), bx + width / 2 - el.width / 2, by + height / 2 - el.height / 2);
  const cx = el.x + el.width / 2 + dx;
  const cy = el.y + el.height / 2 + dy;
  return { x: clean(cx - width / 2), y: clean(cy - height / 2), width, height };
}

const sameFrame = (a: Frame, b: Frame) =>
  Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.width - b.width) < 0.01 && Math.abs(a.height - b.height) < 0.01;

/**
 * The document with every automatic box fitted: texts to their text (see
 * fitTextFrame), then the groups that wrap their items to them (see
 * groupFrame), innermost first. Returns the same object when nothing
 * changes.
 */
export function fitTextBoxes(doc: TemplateDocument, ctx: TextContext): TemplateDocument {
  const fit = (elements: Element[]): Element[] => {
    let changed = false;
    const next = elements.map((el) => {
      if (el.type === 'group') {
        const children = fit(el.children);
        let group: GroupElement = children === el.children ? el : { ...el, children };
        if (group.box === 'auto') {
          const framed = reframeGroup(group, groupFrame(group, ctx));
          if (!sameFrame(framed, group)) group = framed;
        }
        if (group === el) return el;
        changed = true;
        return group;
      }
      if (el.type !== 'text') return el;
      const frame = fitTextFrame(el, ctx);
      if (!frame || sameFrame(frame, el)) return el;
      changed = true;
      return { ...el, ...frame };
    });
    return changed ? next : elements;
  };
  let changed = false;
  const pages = doc.pages.map((page) => {
    const elements = fit(page.elements);
    if (elements === page.elements) return page;
    changed = true;
    return { ...page, elements };
  });
  return changed ? { ...doc, pages } : doc;
}
