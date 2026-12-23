// drawList.ts
// The engine's output: per page, a list of drawing operations with final
// positions. The SVG painter (editor) and the PDF painter (API) only draw
// these — neither decides where anything goes.
//
// Every operation carries `matrix` (local → page space, origin at the
// page's top-left, y down) and its geometry in local coordinates. Text:
// (x, y) is the start of the baseline.

import type { FontRef } from './fonts';
import type { Matrix, Rect } from './geometry';
import type { Fill, Stroke } from './schema';

/**
 * A clipping area: the rectangle (x, y, width, height), with rounded
 * corners, in the local space of `matrix`. `id` is the element that clips
 * (several operations share one area: a painter may define it once).
 */
export interface ClipShape {
  id: string;
  matrix: Matrix;
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

interface OpBase {
  /** Element that produced the operation ("background" for the page background). */
  elementId: string;
  matrix: Matrix;
  /** Combined opacity (element × parent groups). */
  opacity: number;
  /**
   * Areas the operation is cut to (Recortar conteúdo of the groups around it,
   * of its text box, the rounded corners of an image), outermost first;
   * absent = none.
   */
  clips?: ClipShape[];
}

export interface TextOp extends OpBase {
  kind: 'text';
  x: number;
  y: number;
  text: string;
  font: FontRef;
  size: number;
  color: string;
}

export interface LineOp extends OpBase {
  kind: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: Stroke;
}

export interface RectOp extends OpBase {
  kind: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
  /** Rounded corners (already limited to half the smaller side); absent = square. */
  radius?: number;
  fill: Fill | null;
  stroke: Stroke | null;
}

export interface EllipseOp extends OpBase {
  kind: 'ellipse';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  fill: Fill | null;
  stroke: Stroke | null;
}

export interface PolygonOp extends OpBase {
  kind: 'polygon';
  points: [number, number][];
  fill: Fill | null;
  stroke: Stroke | null;
}

export interface ImageOp extends OpBase {
  kind: 'image';
  assetId: string;
  /** Where the whole image is drawn (may exceed `clip` with fit = cover). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Visible area; null = no clipping. */
  clip: Rect | null;
}

export type DrawOp = TextOp | LineOp | RectOp | EllipseOp | PolygonOp | ImageOp;

export type WarningCode =
  | 'overflow'
  | 'missing_variable'
  | 'missing_font'
  | 'missing_font_variant'
  | 'missing_asset';

export interface LayoutWarning {
  elementId: string;
  /** Element name (or type) for messages. */
  elementName: string;
  pageIndex: number;
  code: WarningCode;
  message: string;
}

export interface PageLayout {
  width: number;
  height: number;
  ops: DrawOp[];
}

export interface DocumentLayout {
  pages: PageLayout[];
  warnings: LayoutWarning[];
}
