// Where the digital signature stamp lands (docs/templates/design.md §6.3).
//
// The signing platform (Portal de Assinaturas Energisa) always writes the
// same two stamps, in the same place, over every page of the PDF: two lines
// of 8 pt text along the bottom and the same two lines turned 90° along the
// right edge. The editor doesn't stop anyone from putting things there; it
// draws the area on the page and warns about the items it would cover.
// With the area turned off (Exibir menu), only the parts some item touches
// show up, while it touches them.
//
// Measured on a signed certificate (A4 landscape), in the PDF's own
// coordinates (origin at the bottom-left corner):
//   - bottom stamp: x 58.4 → 535.6, from 24.7 to 43.1 pt above the bottom;
//   - side stamp: 32.3 to 50.4 pt from the right edge, y 56 → 533.2.
// Both lines are 477 pt long at most (the second one, with the URL and the
// code; the first grows with the signer's name, and with several signers
// it may get longer than that).
//
// A4 portrait hasn't been measured: the same distances from the bottom-left
// corner (bottom stamp) and from the bottom-right corner (side stamp) are
// assumed, as the platform places the stamps in PDF coordinates.

import { pageBounds, type Element, type Page, type Rect } from "@certificados/template-engine";

/** Safety margin around the stamp text: 3 mm. */
export const SIGNATURE_MARGIN = 8.5;

/** Length of the stamp lines along the page (pt). */
const STAMP_LENGTH = 478;
/** Height of the two lines together (pt). */
const STAMP_THICKNESS = 19;
/** Bottom stamp: from the left edge, and from the bottom edge to its lower line. */
const BOTTOM_LEFT = 58;
const BOTTOM_OFFSET = 24.5;
/** Side stamp: from the right edge to its outer line, and from the bottom edge to its start. */
const SIDE_RIGHT = 31.5;
const SIDE_BOTTOM = 55.5;

/** Items bigger than this share of the page are backdrops: the stamp over them is expected. */
const BACKDROP_SHARE = 0.5;

export interface SignatureZone {
  key: "bottom" | "side";
  /** Where the stamp text goes. */
  stamp: Rect;
  /** The stamp plus the safety margin: items here get the warning. */
  safe: Rect;
}

export function signatureZones(width: number, height: number): SignatureZone[] {
  const grow = (r: Rect): Rect => ({
    x: r.x - SIGNATURE_MARGIN,
    y: r.y - SIGNATURE_MARGIN,
    width: r.width + 2 * SIGNATURE_MARGIN,
    height: r.height + 2 * SIGNATURE_MARGIN,
  });
  const bottom: Rect = { x: BOTTOM_LEFT, y: height - BOTTOM_OFFSET - STAMP_THICKNESS, width: STAMP_LENGTH, height: STAMP_THICKNESS };
  const side: Rect = { x: width - SIDE_RIGHT - STAMP_THICKNESS, y: height - SIDE_BOTTOM - STAMP_LENGTH, width: STAMP_THICKNESS, height: STAMP_LENGTH };
  return [
    { key: "bottom", stamp: bottom, safe: grow(bottom) },
    { key: "side", stamp: side, safe: grow(side) },
  ];
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

export interface SignatureConflict {
  element: Element;
  /** The item reaches the stamp text itself, not only the margin. */
  onStamp: boolean;
  /** Parts of the area the item touches. */
  zones: SignatureZone["key"][];
  /** The warning was ignored for this item (warnings.ts): nothing is drawn for it. */
  ignored: boolean;
}

/**
 * Visible items of the page (top level: a group counts as one) whose box
 * reaches the signature area. Backdrops, items covering half the page or
 * more, are left out.
 */
export function signatureConflicts(page: Page, width: number, height: number): SignatureConflict[] {
  const zones = signatureZones(width, height);
  const out: SignatureConflict[] = [];
  for (const el of page.elements) {
    if (el.hidden) continue;
    const box = pageBounds(page, el.id);
    if (!box || box.width * box.height >= BACKDROP_SHARE * width * height) continue;
    const touched = zones.filter((z) => overlaps(box, z.safe));
    if (touched.length === 0) continue;
    out.push({
      element: el,
      onStamp: touched.some((z) => overlaps(box, z.stamp)),
      zones: touched.map((z) => z.key),
      ignored: Boolean(el.ignoredWarnings?.includes(SIGNATURE_WARNING)),
    });
  }
  return out;
}

/** Code of the signature warning, as kept in an element's `ignoredWarnings`. */
export const SIGNATURE_WARNING = "signature";

export function signatureMessage(c: SignatureConflict): string {
  return c.onStamp
    ? "está onde a assinatura digital é carimbada e provavelmente ficará coberto por ela"
    : "está muito perto da assinatura digital (menos de 3 mm)";
}

/** localStorage key: "off" while the area is hidden. */
export const SIGNATURE_PREF = "editor.signatureArea";
