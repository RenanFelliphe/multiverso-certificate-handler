// text.ts
// Text layout: runs with their own style, variables replaced, word wrap
// (a word wider than the box breaks by character), left/center/right/
// justified alignment, first-line and left indents, line height, space
// after paragraphs, vertical alignment, underline/strike as lines, and
// the overflow modes "shrink to fit" (binary search of the size) and
// "warn".
//
// Coordinates are local to the box (origin top-left, y down).

import type { DrawOp, LineOp, TextOp } from './drawList';
import { IDENTITY, clean } from './geometry';
import type { FontMetrics, FontProvider, FontRef } from './fonts';
import { variantOf } from './fonts';
import type { Overflow, Paragraph, TextContent, TextStyle, TextStyleOverride } from './schema';

const EPS = 1e-6;

export interface TextContext {
  fonts: FontProvider;
  /** Final value of each variable; a missing one is printed as `{name}`. */
  values: Record<string, string>;
}

export interface TextIssue {
  code: 'overflow' | 'missing_variable' | 'missing_font' | 'missing_font_variant';
  message: string;
}

export interface TextLayout {
  /** Operations in local coordinates (identity matrix, opacity 1, no element id). */
  ops: (TextOp | LineOp)[];
  issues: TextIssue[];
  /** Height the text needs. */
  height: number;
  lineCount: number;
  /** Factor applied to every font size (1 = as designed; < 1 = shrunk to fit). */
  scale: number;
  /** Some word was wider than the box and had to break by character. */
  brokeWords: boolean;
}

interface ResolvedStyle extends TextStyle {
  ref: FontRef;
  metrics: FontMetrics;
}

interface Segment {
  text: string;
  style: ResolvedStyle;
  width: number;
}

type Item = { kind: 'word'; segments: Segment[]; width: number } | { kind: 'space'; segment: Segment } | { kind: 'break' };

interface Line {
  items: Item[];
  width: number;
  spaces: number;
  firstOfParagraph: boolean;
  lastOfParagraph: boolean;
  /** Ended by an explicit line break (not justified, like the last line). */
  hardBreak: boolean;
  /** Style used for the height of an empty line. */
  emptyStyle: ResolvedStyle;
}

const measure = (text: string, style: ResolvedStyle) => (style.metrics.advance(text) * style.fontSize) / style.metrics.unitsPerEm;

class StyleResolver {
  readonly issues: TextIssue[] = [];
  private readonly reported = new Set<string>();
  private readonly cache = new Map<string, ResolvedStyle | null>();

  constructor(
    private readonly fonts: FontProvider,
    private readonly scale: number
  ) {}

  private report(key: string, issue: TextIssue) {
    if (this.reported.has(key)) return;
    this.reported.add(key);
    this.issues.push(issue);
  }

  resolve(base: TextStyle, override?: TextStyleOverride): ResolvedStyle | null {
    const style: TextStyle = { ...base, ...stripUndefined(override) };
    const cacheKey = JSON.stringify(style);
    if (this.cache.has(cacheKey)) return this.cache.get(cacheKey)!;
    let ref: FontRef = { family: style.fontFamily, variant: variantOf(style.bold, style.italic) };
    let metrics = this.fonts.get(ref);
    if (!metrics) {
      const regular: FontRef = { family: style.fontFamily, variant: 'regular' };
      const fallback = ref.variant === 'regular' ? null : this.fonts.get(regular);
      if (fallback) {
        this.report(`v:${ref.family}|${ref.variant}`, {
          code: 'missing_font_variant',
          message: `a fonte ${ref.family} não tem a variação ${VARIANT_LABELS[ref.variant]}; usada a regular`,
        });
        ref = regular;
        metrics = fallback;
      } else {
        this.report(`f:${ref.family}`, { code: 'missing_font', message: `fonte não encontrada: ${ref.family}` });
        this.cache.set(cacheKey, null);
        return null;
      }
    }
    const resolved: ResolvedStyle = { ...style, fontSize: style.fontSize * this.scale, ref, metrics };
    this.cache.set(cacheKey, resolved);
    return resolved;
  }

  missingVariable(name: string) {
    this.report(`m:${name}`, { code: 'missing_variable', message: `variável sem valor: {${name}}` });
  }
}

const VARIANT_LABELS = { regular: 'regular', bold: 'negrito', italic: 'itálico', boldItalic: 'negrito itálico' } as const;

function stripUndefined<T extends object>(value: T | undefined): Partial<T> {
  if (!value) return {};
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Splits a paragraph into words, single spaces and explicit line breaks. */
function tokenize(paragraph: Paragraph, base: TextStyle, ctx: TextContext, styles: StyleResolver): { items: Item[]; lastStyle: ResolvedStyle | null } {
  const items: Item[] = [];
  let lastStyle: ResolvedStyle | null = styles.resolve(base);
  for (const run of paragraph.runs) {
    const style = styles.resolve(base, run.style);
    if (!style) continue;
    lastStyle = style;
    let text: string;
    if ('variable' in run) {
      const value = ctx.values[run.variable];
      if (value === undefined) styles.missingVariable(run.variable);
      text = value ?? `{${run.variable}}`;
    } else {
      text = run.text;
    }
    for (const chunk of text.replace(/\r\n?/g, '\n').split(/(\s+)/)) {
      if (chunk === '') continue;
      if (/^\s+$/.test(chunk)) {
        const breaks = (chunk.match(/\n/g) ?? []).length;
        if (breaks > 0) {
          for (let i = 0; i < breaks; i++) items.push({ kind: 'break' });
          continue;
        }
        const prev = items[items.length - 1];
        // collapse runs of spaces (also across runs); drop leading spaces
        if (prev && prev.kind === 'word') items.push({ kind: 'space', segment: { text: ' ', style, width: measure(' ', style) } });
        continue;
      }
      const segment: Segment = { text: chunk, style, width: measure(chunk, style) };
      const prev = items[items.length - 1];
      if (prev && prev.kind === 'word') {
        // a word continuing in another run ("{nome}," → "Ana" + ",")
        prev.segments.push(segment);
        prev.width += segment.width;
      } else {
        items.push({ kind: 'word', segments: [segment], width: segment.width });
      }
    }
  }
  return { items, lastStyle };
}

/** Breaks a word wider than `avail` into pieces by character. */
function breakWord(word: Extract<Item, { kind: 'word' }>, firstAvail: number, avail: number): Extract<Item, { kind: 'word' }>[] {
  const pieces: Extract<Item, { kind: 'word' }>[] = [];
  let current: Segment[] = [];
  let width = 0;
  let limit = firstAvail;
  const flush = () => {
    if (current.length) pieces.push({ kind: 'word', segments: current, width });
    current = [];
    width = 0;
    limit = avail;
  };
  for (const segment of word.segments) {
    for (const ch of Array.from(segment.text)) {
      const w = measure(ch, segment.style);
      if (width > 0 && width + w > limit + EPS) flush();
      const last = current[current.length - 1];
      if (last && last.style === segment.style) {
        last.text += ch;
        last.width += w;
      } else {
        current.push({ text: ch, style: segment.style, width: w });
      }
      width += w;
    }
  }
  flush();
  return pieces;
}

function breakLines(paragraph: Paragraph, items: Item[], boxWidth: number, emptyStyle: ResolvedStyle): { lines: Line[]; brokeWords: boolean } {
  const lines: Line[] = [];
  let brokeWords = false;
  const newLine = (first: boolean): Line => ({
    items: [],
    width: 0,
    spaces: 0,
    firstOfParagraph: first,
    lastOfParagraph: false,
    hardBreak: false,
    emptyStyle,
  });
  let line = newLine(true);
  let pendingSpace: Extract<Item, { kind: 'space' }> | null = null;
  const availFor = (l: Line) => Math.max(0, boxWidth - paragraph.indentLeft - (l.firstOfParagraph ? paragraph.indentFirstLine : 0));
  const push = (hard: boolean) => {
    line.hardBreak = hard;
    lines.push(line);
    line = newLine(false);
    pendingSpace = null;
  };
  const place = (word: Extract<Item, { kind: 'word' }>) => {
    line.items.push(word);
    line.width += word.width;
  };

  for (const item of items) {
    if (item.kind === 'break') {
      push(true);
      continue;
    }
    if (item.kind === 'space') {
      if (line.items.length > 0) pendingSpace = item;
      continue;
    }
    const avail = availFor(line);
    if (line.items.length > 0) {
      const spaceWidth = pendingSpace ? pendingSpace.segment.width : 0;
      if (line.width + spaceWidth + item.width <= avail + EPS) {
        if (pendingSpace) {
          line.items.push(pendingSpace);
          line.width += spaceWidth;
          line.spaces += 1;
        }
        pendingSpace = null;
        place(item);
        continue;
      }
      push(false);
    }
    pendingSpace = null;
    const freshAvail = availFor(line);
    if (item.width > freshAvail + EPS) {
      brokeWords = true;
      const pieces = breakWord(item, freshAvail, availFor({ ...line, firstOfParagraph: false }));
      pieces.forEach((piece, i) => {
        if (i > 0) push(false);
        place(piece);
      });
    } else {
      place(item);
    }
  }
  lines.push(line);
  line.lastOfParagraph = true;
  return { lines, brokeWords };
}

interface LineBox {
  height: number;
  /** Baseline distance from the line's top. */
  baseline: number;
}

/** Baseline inside a line: half the leading above the glyph box, like CSS. */
export function lineBox(styles: { fontSize: number; metrics: FontMetrics }[], lineHeight: number): LineBox {
  let maxSize = 0;
  let ascent = 0;
  let descent = 0;
  for (const s of styles) {
    maxSize = Math.max(maxSize, s.fontSize);
    ascent = Math.max(ascent, (s.metrics.ascent * s.fontSize) / s.metrics.unitsPerEm);
    descent = Math.min(descent, (s.metrics.descent * s.fontSize) / s.metrics.unitsPerEm);
  }
  const height = maxSize * lineHeight;
  return { height, baseline: (height - (ascent - descent)) / 2 + ascent };
}

function lineStyles(line: Line): ResolvedStyle[] {
  const styles: ResolvedStyle[] = [];
  for (const item of line.items) {
    if (item.kind === 'word') for (const s of item.segments) styles.push(s.style);
  }
  return styles.length ? styles : [line.emptyStyle];
}

interface Laid {
  ops: (TextOp | LineOp)[];
  height: number;
  lineCount: number;
  brokeWords: boolean;
}

function layoutAt(content: TextContent, width: number, height: number, ctx: TextContext, styles: StyleResolver): Laid | null {
  const base = styles.resolve(content.style);
  if (!base) return null;
  const blocks: { paragraph: Paragraph; lines: Line[] }[] = [];
  let brokeWords = false;
  for (const paragraph of content.paragraphs) {
    const { items, lastStyle } = tokenize(paragraph, content.style, ctx, styles);
    const broken = breakLines(paragraph, items, width, lastStyle ?? base);
    brokeWords ||= broken.brokeWords;
    blocks.push({ paragraph, lines: broken.lines });
  }

  // Heights first (vertical alignment needs the total).
  let total = 0;
  const boxes = blocks.map((block, b) => {
    const lineBoxes = block.lines.map((line) => lineBox(lineStyles(line), block.paragraph.lineHeight));
    total += lineBoxes.reduce((sum, l) => sum + l.height, 0);
    if (b < blocks.length - 1) total += block.paragraph.spaceAfter;
    return lineBoxes;
  });
  let top = 0;
  if (content.verticalAlign === 'middle') top = (height - total) / 2;
  if (content.verticalAlign === 'bottom') top = height - total;

  const ops: (TextOp | LineOp)[] = [];
  let lineCount = 0;
  blocks.forEach((block, b) => {
    const { paragraph } = block;
    block.lines.forEach((line, l) => {
      const box = boxes[b][l];
      const baseline = top + box.baseline;
      lineCount += 1;
      emitLine(line, paragraph, width, baseline, ops);
      top += box.height;
    });
    if (b < blocks.length - 1) top += paragraph.spaceAfter;
  });
  return { ops, height: total, lineCount, brokeWords };
}

function emitLine(line: Line, paragraph: Paragraph, width: number, baseline: number, ops: (TextOp | LineOp)[]): void {
  const start = paragraph.indentLeft + (line.firstOfParagraph ? paragraph.indentFirstLine : 0);
  const avail = Math.max(0, width - start);
  const free = avail - line.width;
  let x = start;
  let extraPerSpace = 0;
  const justify = paragraph.align === 'justify' && !line.lastOfParagraph && !line.hardBreak && line.spaces > 0;
  if (justify) extraPerSpace = free / line.spaces;
  else if (paragraph.align === 'center') x += Math.max(0, free / 2);
  else if (paragraph.align === 'right') x += Math.max(0, free);

  // Consecutive segments with the same style become one operation (spaces
  // included), except when justifying: then each word is placed alone.
  let open: { op: TextOp; style: ResolvedStyle; width: number } | null = null;
  const close = () => {
    if (!open) return;
    ops.push(open.op);
    decorate(open.op, open.style, open.width, ops);
    open = null;
  };
  for (const item of line.items) {
    const segments = item.kind === 'word' ? item.segments : item.kind === 'space' ? [item.segment] : [];
    for (const segment of segments) {
      const isSpace = item.kind === 'space';
      const advance = segment.width + (isSpace ? extraPerSpace : 0);
      if (isSpace && justify) {
        close();
        x += advance;
        continue;
      }
      const current = open as { op: TextOp; style: ResolvedStyle; width: number } | null;
      if (current && current.style === segment.style) {
        current.op.text += segment.text;
        current.width += segment.width;
      } else {
        close();
        open = {
          style: segment.style,
          width: segment.width,
          op: {
            kind: 'text',
            elementId: '',
            matrix: IDENTITY,
            opacity: 1,
            x: clean(x),
            y: clean(baseline),
            text: segment.text,
            font: segment.style.ref,
            size: clean(segment.style.fontSize),
            color: segment.style.color,
          },
        };
      }
      x += advance;
    }
  }
  close();
}

function decorate(op: TextOp, style: ResolvedStyle, width: number, ops: (TextOp | LineOp)[]): void {
  if (!style.underline && !style.strike) return;
  const { metrics, fontSize, color } = style;
  const unit = fontSize / metrics.unitsPerEm;
  const thickness = Math.max(0.5, (metrics.underlineThickness || metrics.unitsPerEm * 0.05) * unit);
  const line = (y: number): LineOp => ({
    kind: 'line',
    elementId: '',
    matrix: IDENTITY,
    opacity: 1,
    x1: op.x,
    y1: clean(y),
    x2: clean(op.x + width),
    y2: clean(y),
    stroke: { color, opacity: 1, width: clean(thickness), style: 'solid' },
  });
  if (style.underline) ops.push(line(op.y - (metrics.underlinePosition || -metrics.unitsPerEm * 0.1) * unit));
  if (style.strike) ops.push(line(op.y - metrics.ascent * unit * 0.3));
}

/**
 * Lays out a text content inside a `width` × `height` box. With
 * overflow = shrink, every font size is reduced together (binary search)
 * until the text fits, but never below `minFontSize` for the base size.
 */
export function layoutText(content: TextContent, width: number, height: number, overflow: Overflow, ctx: TextContext): TextLayout {
  const run = (scale: number) => {
    const styles = new StyleResolver(ctx.fonts, scale);
    return { laid: layoutAt(content, width, height, ctx, styles), issues: styles.issues };
  };
  const fits = (laid: Laid) => laid.height <= height + 0.01;

  let scale = 1;
  let result = run(1);
  if (!result.laid) return { ops: [], issues: result.issues, height: 0, lineCount: 0, scale: 1, brokeWords: false };

  if (overflow.mode === 'shrink' && (!fits(result.laid) || result.laid.brokeWords)) {
    const base = content.style.fontSize;
    const minScale = Math.min(1, overflow.minFontSize / base);
    const good = (laid: Laid) => fits(laid) && !laid.brokeWords;
    let lo = minScale;
    let hi = 1;
    const atMin = run(minScale);
    if (atMin.laid && good(atMin.laid)) {
      // largest scale that still fits, to 0.01 pt of the base size
      while ((hi - lo) * base > 0.01) {
        const mid = (lo + hi) / 2;
        const attempt = run(mid);
        if (attempt.laid && good(attempt.laid)) lo = mid;
        else hi = mid;
      }
      scale = Math.floor(lo * base * 100) / 100 / base;
      result = run(scale);
    } else {
      scale = minScale;
      result = atMin;
    }
  }

  const laid = result.laid!;
  const issues = [...result.issues];
  if (!fits(laid)) {
    issues.push({
      code: 'overflow',
      message:
        overflow.mode === 'shrink'
          ? `o texto não cabe na caixa nem com a fonte no tamanho mínimo (${overflow.minFontSize} pt)`
          : `o texto não cabe na caixa (${laid.lineCount} linha(s), ${round(laid.height)} pt de ${round(height)} pt)`,
    });
  }
  return { ops: laid.ops, issues, height: laid.height, lineCount: laid.lineCount, scale, brokeWords: laid.brokeWords };
}

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * Distance from the top of a text box to the first baseline, for a single
 * style — to place a box so its first line sits on a given baseline.
 */
export function firstBaselineOffset(metrics: FontMetrics, fontSize: number, lineHeight: number): number {
  return lineBox([{ fontSize, metrics }], lineHeight).baseline;
}

export type { DrawOp };
