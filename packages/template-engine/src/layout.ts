// layout.ts
// Document → draw list. Walks the pages and their elements (groups and
// rotation accumulate in the matrix, opacity multiplies) and asks each
// element type for its operations.

import type { DocumentLayout, DrawOp, LayoutWarning, PageLayout, WarningCode } from './drawList';
import type { FontProvider } from './fonts';
import { IDENTITY, apply, clean, cleanMatrix, elementMatrix, fitImage, multiply, polygonPoints, rotate, type Matrix } from './geometry';
import type { Element, Page, TemplateDocument, TextElement } from './schema';
import { pageDimensions } from './schema';
import { layoutTable } from './table';
import { layoutText, type TextContext } from './text';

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

    const visit = (elements: Element[], parent: Matrix, parentOpacity: number) => {
      for (const el of elements) {
        if (el.hidden) continue;
        const matrix = cleanMatrix(elementMatrix(parent, el));
        const opacity = parentOpacity * el.opacity;
        const push = (op: DrawOp) => ops.push({ ...op, elementId: el.id, matrix, opacity });

        switch (el.type) {
          case 'group':
            visit(el.children, matrix, opacity);
            break;
          case 'text': {
            const laid = layoutText(el, el.width, el.height, { box: el.box, wrap: el.wrap, fit: el.fitText }, ctx);
            laid.ops.forEach(push);
            for (const issue of laid.issues) warn(el, issue.code, issue.message);
            break;
          }
          case 'table': {
            const laid = layoutTable(el, ctx);
            laid.ops.forEach(push);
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
            ops.push({ kind: 'image', elementId: el.id, matrix: flipped, opacity, assetId: el.assetId, ...rect, clip: el.fit === 'cover' ? box : null });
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
          case 'polygon':
            if (!el.fill && !el.stroke) break;
            push({ kind: 'polygon', elementId: el.id, matrix, opacity, points: polygonPoints(el.sides, el.width, el.height), fill: el.fill, stroke: el.stroke });
            break;
        }
      }
    };
    visit(page.elements, IDENTITY, 1);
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
 * Frame an auto text box takes for these values (in its parent's
 * coordinates): the text's own size, with the anchor (alignment) where it
 * was — rotation included. Null when the text can't be measured (font not
 * loaded) or the box is fixed.
 */
export function fitTextFrame(el: TextElement, ctx: TextContext): Frame | null {
  if (el.box === 'fixed') return null;
  const laid = layoutText(el, el.width, el.height, { box: el.box, wrap: el.wrap }, ctx);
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
 * The document with every auto text box fitted to its text (see
 * fitTextFrame). Returns the same object when nothing changes.
 */
export function fitTextBoxes(doc: TemplateDocument, ctx: TextContext): TemplateDocument {
  const fit = (elements: Element[]): Element[] => {
    let changed = false;
    const next = elements.map((el) => {
      if (el.type === 'group') {
        const children = fit(el.children);
        if (children === el.children) return el;
        changed = true;
        return { ...el, children };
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
