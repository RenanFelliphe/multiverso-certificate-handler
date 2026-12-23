// geometry.ts
// 2D affine matrices [a, b, c, d, e, f]:  x' = a·x + c·y + e,  y' = b·x + d·y + f
// (the PDF/SVG convention). Page space: origin at the top-left, y down.

export type Matrix = [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** m1 · m2: applies m2 first, then m1. */
export function multiply(m1: Matrix, m2: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];

/** Clockwise rotation (y down) by `degrees` around the origin. */
export function rotate(degrees: number): Matrix {
  const r = (degrees * Math.PI) / 180;
  const cos = clean(Math.cos(r));
  const sin = clean(Math.sin(r));
  return [cos, sin, -sin, cos, 0, 0];
}

export function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Removes floating noise (cos 90° = 6e-17 → 0) so snapshots stay readable. */
export function clean(n: number): number {
  const rounded = Math.round(n * 1e9) / 1e9;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export const cleanMatrix = (m: Matrix): Matrix => m.map(clean) as Matrix;

/**
 * Matrix of an element: its box at (x, y), rotated around its center.
 * Local coordinates: origin at the box's top-left, y down.
 */
export function elementMatrix(parent: Matrix, box: { x: number; y: number; width: number; height: number; rotation: number }): Matrix {
  let m = multiply(parent, translate(box.x, box.y));
  if (box.rotation % 360 !== 0) {
    const cx = box.width / 2;
    const cy = box.height / 2;
    m = multiply(m, multiply(translate(cx, cy), multiply(rotate(box.rotation), translate(-cx, -cy))));
  }
  return m;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Axis-aligned box that encloses the rectangle `rect` transformed by `m`. */
export function boundingBox(m: Matrix, rect: Rect): Rect {
  const corners = [
    apply(m, rect.x, rect.y),
    apply(m, rect.x + rect.width, rect.y),
    apply(m, rect.x, rect.y + rect.height),
    apply(m, rect.x + rect.width, rect.y + rect.height),
  ];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x: clean(x), y: clean(y), width: clean(Math.max(...xs) - x), height: clean(Math.max(...ys) - y) };
}

/**
 * Vertices of a regular polygon inscribed in the box (first vertex at the
 * top). Four sides are the box itself (a square or rectangle, not a
 * diamond): rotate the element 45° for a diamond.
 */
export function polygonPoints(sides: number, width: number, height: number): [number, number][] {
  if (sides === 4) return [[0, 0], [clean(width), 0], [clean(width), clean(height)], [0, clean(height)]];
  const points: [number, number][] = [];
  for (let i = 0; i < sides; i++) {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / sides;
    points.push([clean(width / 2 + (width / 2) * Math.cos(angle)), clean(height / 2 + (height / 2) * Math.sin(angle))]);
  }
  return points;
}

/**
 * Where an image of `natural` size goes inside `box`:
 * cover = fills the box (excess cropped), contain = fits whole, stretch = box.
 */
export function fitImage(fit: 'cover' | 'contain' | 'stretch', natural: { width: number; height: number }, box: Rect): Rect {
  if (fit === 'stretch' || natural.width <= 0 || natural.height <= 0) return { ...box };
  const sx = box.width / natural.width;
  const sy = box.height / natural.height;
  const scale = fit === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy);
  const width = natural.width * scale;
  const height = natural.height * scale;
  return {
    x: clean(box.x + (box.width - width) / 2),
    y: clean(box.y + (box.height - height) / 2),
    width: clean(width),
    height: clean(height),
  };
}
