// text.ts
// Text layout: runs with their own style, variables replaced, line breaks
// by word or by character, left/center/right/justified alignment,
// first-line and left indents, line height, space after paragraphs,
// vertical alignment and underline/strike as lines. The font size is
// always the designed one: a fixed box wraps the text, an auto box takes
// the text's size (design §9.3).
//
// Coordinates are local to the box (origin top-left, y down).

import type { DrawOp, LineOp, TextOp } from './drawList';
import { IDENTITY, clean } from './geometry';
import type { FontMetrics, FontProvider, FontRef } from './fonts';
import { variantOf } from './fonts';
import type { Paragraph, TextBox, TextContent, TextStyle, TextStyleOverride, TextWrap } from './schema';
import { SENTENCE_CASE_VARIABLES } from './variables';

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

export interface TextBoxOptions {
  box: TextBox;
  wrap: TextWrap;
  /**
   * Word wrap only: a word wider than the box breaks by character instead
   * of sticking out (table cells, which only grow in height).
   */
  breakLongWords?: boolean;
  /** Fixed box only: scale the text to fill the box (see TextElement.fitText). */
  fit?: boolean;
}

export interface TextLayout {
  /** Operations in local coordinates (identity matrix, opacity 1, no element id). */
  ops: (TextOp | LineOp)[];
  issues: TextIssue[];
  /** Height the text needs. */
  height: number;
  lineCount: number;
  /** Some word was wider than the box and had to break by character. */
  brokeWords: boolean;
  /**
   * The box the text occupies, in the coordinates of the given box: the
   * given box itself when fixed; when auto, the text's own size placed by
   * its anchor (alignment). Null when the base font is missing.
   */
  box: { x: number; y: number; width: number; height: number } | null;
  /** Scale applied to the designed text to fill the box (fit); 1 otherwise. */
  scale: number;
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

/** Letter and word spacing of a paragraph (points; absent = 0). */
const spacingOf = (p: Paragraph) => ({ letter: p.letterSpacing ?? 0, word: p.wordSpacing ?? 0 });

/** Width of a text with `letter` points after every character. */
const measureSpaced = (text: string, style: ResolvedStyle, letter: number) =>
  measure(text, style) + (letter ? letter * Array.from(text).length : 0);

class StyleResolver {
  readonly issues: TextIssue[] = [];
  private readonly reported = new Set<string>();
  private readonly cache = new Map<string, ResolvedStyle | null>();

  constructor(private readonly fonts: FontProvider) {}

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
    const resolved: ResolvedStyle = { ...style, ref, metrics };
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
  const spacing = spacingOf(paragraph);
  // the paragraph's text so far: a mid-sentence variable opening a sentence gets a capital
  let before = '';
  for (const run of paragraph.runs) {
    const style = styles.resolve(base, run.style);
    if (!style) continue;
    lastStyle = style;
    let text: string;
    if ('variable' in run) {
      const value = ctx.values[run.variable];
      if (value === undefined) styles.missingVariable(run.variable);
      text = value ?? `{${run.variable}}`;
      if (value !== undefined && SENTENCE_CASE_VARIABLES.has(run.variable) && /(^|[.!?])\s*$/.test(before)) {
        text = text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1);
      }
    } else {
      text = run.text;
    }
    before += text;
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
        if (prev && prev.kind === 'word') items.push({ kind: 'space', segment: { text: ' ', style, width: measure(' ', style) + spacing.letter + spacing.word } });
        continue;
      }
      const segment: Segment = { text: chunk, style, width: measureSpaced(chunk, style, spacing.letter) };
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

type Word = Extract<Item, { kind: 'word' }>;
type Space = Extract<Item, { kind: 'space' }>;

function appendChar(segments: Segment[], ch: string, style: ResolvedStyle, width: number) {
  const last = segments[segments.length - 1];
  if (last && last.style === style) {
    last.text += ch;
    last.width += width;
  } else {
    segments.push({ text: ch, style, width });
  }
}

/**
 * Splits a word where it stops fitting in `room`: the head that fits and
 * the rest. With `force`, the head takes at least one character (a line
 * never stays empty); without it, the head may be null.
 */
function splitWord(word: Word, room: number, force: boolean, letter: number): [Word | null, Word | null] {
  const head: Segment[] = [];
  const tail: Segment[] = [];
  let headWidth = 0;
  let tailWidth = 0;
  let full = false;
  for (const segment of word.segments) {
    for (const ch of Array.from(segment.text)) {
      const w = measure(ch, segment.style) + letter;
      if (!full && (headWidth + w <= room + EPS || (force && headWidth === 0))) {
        appendChar(head, ch, segment.style, w);
        headWidth += w;
      } else {
        full = true;
        appendChar(tail, ch, segment.style, w);
        tailWidth += w;
      }
    }
  }
  return [
    head.length ? { kind: 'word', segments: head, width: headWidth } : null,
    tail.length ? { kind: 'word', segments: tail, width: tailWidth } : null,
  ];
}

interface Broken {
  lines: Line[];
  /** A word wider than the box was broken by character (breakLongWords). */
  brokeWords: boolean;
  /** A word wider than the box sticks out of it (word wrap). */
  tooWide: boolean;
}

function breakLines(paragraph: Paragraph, items: Item[], boxWidth: number, emptyStyle: ResolvedStyle, wrap: TextWrap, breakLongWords: boolean): Broken {
  const lines: Line[] = [];
  let brokeWords = false;
  let tooWide = false;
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
  let pendingSpace: Space | null = null;
  const { letter } = spacingOf(paragraph);
  const availFor = (l: Line) => Math.max(0, boxWidth - paragraph.indentLeft - (l.firstOfParagraph ? paragraph.indentFirstLine : 0));
  const push = (hard: boolean) => {
    line.hardBreak = hard;
    lines.push(line);
    line = newLine(false);
    pendingSpace = null;
  };
  const place = (word: Word) => {
    line.items.push(word);
    line.width += word.width;
  };
  /** After the space before it, if the line already has something. */
  const placeAfterSpace = (word: Word) => {
    const space = pendingSpace as Space | null;
    if (space && line.items.length > 0) {
      line.items.push(space);
      line.width += space.segment.width;
      line.spaces += 1;
    }
    pendingSpace = null;
    place(word);
  };
  /** The word by character on fresh lines (as many as it takes). */
  const placeByChar = (word: Word) => {
    let rest: Word | null = word;
    while (rest) {
      if (line.items.length > 0) push(false);
      const [head, tail] = splitWord(rest, availFor(line), true, letter);
      place(head!);
      rest = tail;
    }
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
    const space = pendingSpace as Space | null;
    const spaceWidth = line.items.length > 0 && space ? space.segment.width : 0;
    if (line.width + spaceWidth + item.width <= avail + EPS) {
      placeAfterSpace(item);
      continue;
    }

    if (wrap === 'char') {
      // fill what is left of this line, then go on in the next ones
      let rest: Word | null = item;
      if (line.items.length > 0) {
        const [head, tail] = splitWord(item, avail - line.width - spaceWidth, false, letter);
        if (head) placeAfterSpace(head);
        rest = tail;
      }
      if (rest) placeByChar(rest);
      continue;
    }

    // word wrap: the word goes whole to the next line
    if (line.items.length > 0) push(false);
    pendingSpace = null;
    if (item.width <= availFor(line) + EPS) {
      place(item);
    } else if (breakLongWords) {
      brokeWords = true;
      placeByChar(item);
    } else {
      tooWide = true;
      place(item);
    }
  }
  lines.push(line);
  line.lastOfParagraph = true;
  return { lines, brokeWords, tooWide };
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
  tooWide: boolean;
  /** Widest line, indents included. */
  maxLineWidth: number;
}

function layoutAt(
  content: TextContent,
  width: number,
  height: number,
  ctx: TextContext,
  styles: StyleResolver,
  wrap: TextWrap,
  breakLongWords: boolean
): Laid | null {
  const base = styles.resolve(content.style);
  if (!base) return null;
  const blocks: { paragraph: Paragraph; lines: Line[] }[] = [];
  let brokeWords = false;
  let tooWide = false;
  let maxLineWidth = 0;
  for (const paragraph of content.paragraphs) {
    const { items, lastStyle } = tokenize(paragraph, content.style, ctx, styles);
    const broken = breakLines(paragraph, items, width, lastStyle ?? base, wrap, breakLongWords);
    brokeWords ||= broken.brokeWords;
    tooWide ||= broken.tooWide;
    for (const line of broken.lines) {
      maxLineWidth = Math.max(maxLineWidth, paragraph.indentLeft + (line.firstOfParagraph ? paragraph.indentFirstLine : 0) + visibleWidth(line, paragraph));
    }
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
  return { ops, height: total, lineCount, brokeWords, tooWide, maxLineWidth };
}

/** Width of a line without the letter spacing after its last character. */
function visibleWidth(line: Line, paragraph: Paragraph): number {
  return line.items.length ? line.width - spacingOf(paragraph).letter : line.width;
}

function emitLine(line: Line, paragraph: Paragraph, width: number, baseline: number, ops: (TextOp | LineOp)[]): void {
  const start = paragraph.indentLeft + (line.firstOfParagraph ? paragraph.indentFirstLine : 0);
  const avail = Math.max(0, width - start);
  const free = avail - visibleWidth(line, paragraph);
  const spacing = spacingOf(paragraph);
  let x = start;
  let extraPerSpace = 0;
  const justify = paragraph.align === 'justify' && !line.lastOfParagraph && !line.hardBreak && line.spaces > 0;
  if (justify) extraPerSpace = free / line.spaces;
  else if (paragraph.align === 'center') x += Math.max(0, free / 2);
  else if (paragraph.align === 'right') x += Math.max(0, free);

  // Consecutive segments with the same style become one operation (spaces
  // included), except when justifying or with word spacing: then each word
  // is placed alone; with letter spacing, each character is.
  const loneSpaces = justify || spacing.word !== 0 || spacing.letter !== 0;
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
      if (isSpace && loneSpaces) {
        close();
        x += segment.width + extraPerSpace;
        continue;
      }
      // with letter spacing every character is placed alone
      const pieces = spacing.letter ? Array.from(segment.text).map((ch) => ({ text: ch, width: measure(ch, segment.style) + spacing.letter })) : [segment];
      for (const piece of pieces) {
        const current = open as { op: TextOp; style: ResolvedStyle; width: number } | null;
        if (current && current.style === segment.style && !spacing.letter) {
          current.op.text += piece.text;
          current.width += piece.width;
        } else {
          close();
          open = {
            style: segment.style,
            width: piece.width,
            op: {
              kind: 'text',
              elementId: '',
              matrix: IDENTITY,
              opacity: 1,
              x: clean(x),
              y: clean(baseline),
              text: piece.text,
              font: segment.style.ref,
              size: clean(segment.style.fontSize),
              color: segment.style.color,
            },
          };
        }
        x += piece.width + (isSpace ? extraPerSpace : 0);
      }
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

/** Wider than any page: an auto box never wraps. */
const NO_WRAP = 1e7;

/**
 * Lays out a text content in a `width` × `height` box; the font size is
 * never changed (except fit, see layoutFit). Fixed: the text wraps inside
 * the box (by word or by character). Auto height: it wraps too, and the
 * box takes the text's height (anchored by `verticalAlign`). Auto: no wrapping, and the box takes the text's size,
 * anchored in the given box by the first paragraph's alignment (left and
 * justified grow to the right, center to both sides, right to the left)
 * and by `verticalAlign` (top grows down, middle both ways, bottom up).
 * Either way the ops are in the given box's coordinates.
 */
export function layoutText(content: TextContent, width: number, height: number, options: TextBoxOptions, ctx: TextContext): TextLayout {
  const styles = new StyleResolver(ctx.fonts);
  const breakLongWords = options.breakLongWords ?? false;
  const none = (): TextLayout => ({ ops: [], issues: [...styles.issues], height: 0, lineCount: 0, brokeWords: false, box: null, scale: 1 });

  if (options.box === 'fixed' && options.fit) return layoutFit(content, width, height, options, ctx);

  if (options.box === 'fixed') {
    const laid = layoutAt(content, width, height, ctx, styles, options.wrap, breakLongWords);
    if (!laid) return none();
    const issues = [...styles.issues];
    if (laid.tooWide) {
      issues.push({ code: 'overflow', message: 'uma palavra é mais larga que a caixa' });
    } else if (laid.height > height + 0.01) {
      issues.push({ code: 'overflow', message: `o texto não cabe na caixa (${laid.lineCount} linha(s), ${round(laid.height)} pt de ${round(height)} pt)` });
    }
    return { ops: laid.ops, issues, height: laid.height, lineCount: laid.lineCount, brokeWords: laid.brokeWords, box: { x: 0, y: 0, width, height }, scale: 1 };
  }

  if (options.box === 'autoHeight') {
    // the width stays and the text wraps; the height is the text's, placed by verticalAlign
    const laid = layoutAt({ ...content, verticalAlign: 'top' }, width, 0, ctx, styles, options.wrap, breakLongWords);
    if (!laid) return none();
    const issues = [...styles.issues];
    if (laid.tooWide) issues.push({ code: 'overflow', message: 'uma palavra é mais larga que a caixa' });
    const boxHeight = laid.height;
    const dy = content.verticalAlign === 'middle' ? (height - boxHeight) / 2 : content.verticalAlign === 'bottom' ? height - boxHeight : 0;
    const ops = laid.ops.map((op): TextOp | LineOp =>
      op.kind === 'text' ? { ...op, y: clean(op.y + dy) } : { ...op, y1: clean(op.y1 + dy), y2: clean(op.y2 + dy) }
    );
    return {
      ops,
      issues,
      height: boxHeight,
      lineCount: laid.lineCount,
      brokeWords: laid.brokeWords,
      box: { x: 0, y: clean(dy), width, height: clean(boxHeight) },
      scale: 1,
    };
  }

  // auto: measure without wrapping, then lay out at the text's own size
  const measured = layoutAt(content, NO_WRAP, 0, ctx, new StyleResolver(ctx.fonts), 'word', false);
  if (!measured) {
    layoutAt(content, NO_WRAP, 0, ctx, styles, 'word', false); // collects the issues
    return none();
  }
  const boxWidth = measured.maxLineWidth;
  const boxHeight = measured.height;
  const laid = layoutAt({ ...content, verticalAlign: 'top' }, boxWidth, boxHeight, ctx, styles, 'word', false)!;
  const align = content.paragraphs[0]?.align ?? 'left';
  const dx = align === 'center' ? (width - boxWidth) / 2 : align === 'right' ? width - boxWidth : 0;
  const dy = content.verticalAlign === 'middle' ? (height - boxHeight) / 2 : content.verticalAlign === 'bottom' ? height - boxHeight : 0;
  const ops = laid.ops.map((op): TextOp | LineOp =>
    op.kind === 'text'
      ? { ...op, x: clean(op.x + dx), y: clean(op.y + dy) }
      : { ...op, x1: clean(op.x1 + dx), x2: clean(op.x2 + dx), y1: clean(op.y1 + dy), y2: clean(op.y2 + dy) }
  );
  return {
    ops,
    issues: [...styles.issues],
    height: boxHeight,
    lineCount: laid.lineCount,
    brokeWords: false,
    box: { x: clean(dx), y: clean(dy), width: clean(boxWidth), height: clean(boxHeight) },
    scale: 1,
  };
}

/** Font sizes the schema allows: the fitted text stays within them. */
const MIN_SIZE = 1;
const MAX_SIZE = 400;

function sizeRange(content: TextContent): { min: number; max: number } {
  let min = content.style.fontSize;
  let max = content.style.fontSize;
  for (const p of content.paragraphs) {
    for (const run of p.runs) {
      const size = run.style?.fontSize;
      if (size === undefined) continue;
      min = Math.min(min, size);
      max = Math.max(max, size);
    }
  }
  return { min, max };
}

/**
 * Fit: the text laid out in a box `1/scale` the size, then everything
 * scaled up by `scale` — the same as scaling font sizes, spacing and
 * indents together. The largest scale whose text fits (height, and no word
 * sticking out) is found by bisection; the sizes stay within 1–400 pt.
 */
function layoutFit(content: TextContent, width: number, height: number, options: TextBoxOptions, ctx: TextContext): TextLayout {
  const fixed: TextBoxOptions = { ...options, fit: false };
  const at = (scale: number) => layoutText(content, width / scale, height / scale, fixed, ctx);
  const fits = (laid: TextLayout, scale: number) => !laid.issues.some((i) => i.code === 'overflow') && laid.height * scale <= height + 0.01;
  const range = sizeRange(content);
  let lo = MIN_SIZE / range.min;
  let hi = MAX_SIZE / range.max;
  if (!(width > 0 && height > 0) || lo >= hi) return scaled(at(1), 1);
  let best = at(lo);
  if (!fits(best, lo)) return scaled(best, lo); // not even the smallest size fits: overflow, as it says
  if (fits(at(hi), hi)) return scaled(at(hi), hi);
  // bisection on a log scale (sizes from 1 to 400 pt span a wide range)
  for (let i = 0; i < 30 && hi / lo > 1.0005; i++) {
    const mid = Math.sqrt(lo * hi);
    const laid = at(mid);
    if (fits(laid, mid)) {
      lo = mid;
      best = laid;
    } else {
      hi = mid;
    }
  }
  return scaled(best, lo);
}

function scaled(laid: TextLayout, scale: number): TextLayout {
  const k = (n: number) => clean(n * scale);
  const ops = laid.ops.map((op): TextOp | LineOp =>
    op.kind === 'text'
      ? { ...op, x: k(op.x), y: k(op.y), size: k(op.size) }
      : { ...op, x1: k(op.x1), y1: k(op.y1), x2: k(op.x2), y2: k(op.y2), stroke: { ...op.stroke, width: k(op.stroke.width) } }
  );
  const box = laid.box && { x: k(laid.box.x), y: k(laid.box.y), width: k(laid.box.width), height: k(laid.box.height) };
  return { ...laid, ops, height: k(laid.height), box, scale: Math.round(scale * 1e6) / 1e6 };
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
