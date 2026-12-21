// fonts.ts
// How the engine measures text. The engine never reads font files: the
// caller hands it a FontProvider (the API and the editor build one from
// the same .ttf/.otf files with fontkit, so both measure identically).
//
// Measuring is synchronous (layout runs many times while shrinking a
// text to fit): load the fonts first — `fontsUsed(doc)` lists them.

import type { TemplateDocument, TextStyle, TextStyleOverride } from './schema';
import { forEachElement } from './schema';

export type FontVariant = 'regular' | 'bold' | 'italic' | 'boldItalic';
export const FONT_VARIANTS: readonly FontVariant[] = ['regular', 'bold', 'italic', 'boldItalic'];

export function variantOf(bold: boolean, italic: boolean): FontVariant {
  if (bold && italic) return 'boldItalic';
  if (bold) return 'bold';
  if (italic) return 'italic';
  return 'regular';
}

export interface FontRef {
  family: string;
  variant: FontVariant;
}

export const fontKey = (ref: FontRef) => `${ref.family}|${ref.variant}`;

/** Metrics of one font file. Distances in font units (`unitsPerEm` per em). */
export interface FontMetrics {
  unitsPerEm: number;
  /** Above the baseline (positive). */
  ascent: number;
  /** Below the baseline (negative). */
  descent: number;
  underlinePosition: number;
  underlineThickness: number;
  /** Sum of the glyph advances of `text`, as the PDF will place them. */
  advance(text: string): number;
}

export interface FontProvider {
  /** Metrics of the family/variant, or null when that variant doesn't exist. */
  get(ref: FontRef): FontMetrics | null;
}

/** The subset of a fontkit Font the engine needs (fontkit isn't a dependency). */
export interface FontkitLikeFont {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  underlinePosition: number;
  underlineThickness: number;
  layout(text: string): { glyphs: { advanceWidth: number }[] };
}

/**
 * Metrics from a fontkit font. Mirrors pdf-lib's `widthOfTextAtSize`
 * (sum of `advanceWidth` of the laid out glyphs, no kerning), which is how
 * the glyphs end up spaced in the PDF.
 */
export function fontkitMetrics(font: FontkitLikeFont): FontMetrics {
  const cache = new Map<string, number>();
  return {
    unitsPerEm: font.unitsPerEm,
    ascent: font.ascent,
    descent: font.descent,
    underlinePosition: font.underlinePosition,
    underlineThickness: font.underlineThickness,
    advance(text) {
      let width = cache.get(text);
      if (width === undefined) {
        width = 0;
        for (const glyph of font.layout(text).glyphs) width += glyph.advanceWidth;
        if (cache.size > 20_000) cache.clear();
        cache.set(text, width);
      }
      return width;
    },
  };
}

/** Provider over a fixed map ("Family|variant" → metrics). */
export function mapFontProvider(fonts: Map<string, FontMetrics> | Record<string, FontMetrics>): FontProvider {
  const map = fonts instanceof Map ? fonts : new Map(Object.entries(fonts));
  return { get: (ref) => map.get(fontKey(ref)) ?? null };
}

/** Every family/variant the document's texts use. */
export function fontsUsed(doc: TemplateDocument): FontRef[] {
  const found = new Map<string, FontRef>();
  const add = (base: TextStyle, override?: TextStyleOverride) => {
    const family = override?.fontFamily ?? base.fontFamily;
    const ref = { family, variant: variantOf(override?.bold ?? base.bold, override?.italic ?? base.italic) };
    found.set(fontKey(ref), ref);
  };
  const addContent = (style: TextStyle, paragraphs: { runs: { style?: TextStyleOverride }[] }[]) => {
    add(style);
    for (const p of paragraphs) for (const run of p.runs) add(style, run.style);
  };
  forEachElement(doc, (el) => {
    if (el.type === 'text') addContent(el.style, el.paragraphs);
    if (el.type === 'table') {
      add(el.style);
      for (const cell of el.cells) if (cell.content) addContent(cell.content.style, cell.content.paragraphs);
    }
  });
  return [...found.values()];
}
