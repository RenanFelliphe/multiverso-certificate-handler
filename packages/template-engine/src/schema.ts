// schema.ts
// The template document (docs/templates/design.md §7) as a zod schema.
// Validated when a draft is saved and when it is published; the inferred
// types are what the rest of the engine works with.
//
// Units: points (1 pt = 1/72 in), origin at the top-left corner of the
// page, y growing downwards. Rotation in degrees, clockwise, around the
// element's center.

import { z } from 'zod';

export const TEMPLATE_SCHEMA_VERSION = 1;

export const PAGE_SIZES = {
  A4_LANDSCAPE: { width: 842, height: 595 },
  A4_PORTRAIT: { width: 595, height: 842 },
} as const;
export type PageSizeName = keyof typeof PAGE_SIZES;

export const LIMITS = { pages: 10, elementsPerPage: 300, nesting: 8 } as const;

/** `minusculas_com_underline`, starting with a letter. */
export const VARIABLE_NAME = /^[a-z][a-z0-9_]{0,39}$/;

const finite = z.number().finite();
const nonNegative = finite.min(0);
const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'cor no formato #RRGGBB')
  .transform((v) => v.toLowerCase());
const opacity = finite.min(0).max(1);

export const fillSchema = z.object({ color: hexColor, opacity: opacity.default(1) });
export type Fill = z.infer<typeof fillSchema>;

export const strokeSchema = z.object({
  color: hexColor,
  opacity: opacity.default(1),
  width: finite.min(0.1).max(50),
  style: z.enum(['solid', 'dashed', 'dotted']).default('solid'),
});
export type Stroke = z.infer<typeof strokeSchema>;

// ---------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------

/** Style of a run; every field optional (inherits from the element's base style). */
export const textStyleOverrideSchema = z.object({
  fontFamily: z.string().min(1).max(80).optional(),
  fontSize: finite.min(1).max(400).optional(),
  color: hexColor.optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strike: z.boolean().optional(),
});
export type TextStyleOverride = z.infer<typeof textStyleOverrideSchema>;

export const textStyleSchema = z.object({
  fontFamily: z.string().min(1).max(80),
  fontSize: finite.min(1).max(400),
  color: hexColor.default('#000000'),
  bold: z.boolean().default(false),
  italic: z.boolean().default(false),
  underline: z.boolean().default(false),
  strike: z.boolean().default(false),
});
export type TextStyle = z.infer<typeof textStyleSchema>;

export const runSchema = z.union([
  z.object({ text: z.string().max(5000), style: textStyleOverrideSchema.optional() }),
  z.object({ variable: z.string().regex(VARIABLE_NAME), style: textStyleOverrideSchema.optional() }),
]);
export type Run = z.infer<typeof runSchema>;

export const paragraphSchema = z.object({
  runs: z.array(runSchema).max(500),
  align: z.enum(['left', 'center', 'right', 'justify']).default('left'),
  indentFirstLine: finite.default(0),
  indentLeft: nonNegative.default(0),
  /** Multiple of the largest font size on the line. */
  lineHeight: finite.min(0.5).max(5).default(1.2),
  /** Points added after the paragraph (not after the last one). */
  spaceAfter: nonNegative.default(0),
  /** Points added after every character (negative tightens); absent = 0. */
  letterSpacing: finite.min(-50).max(200).optional(),
  /** Points added to every space between words (negative tightens); absent = 0. */
  wordSpacing: finite.min(-50).max(200).optional(),
});
export type Paragraph = z.infer<typeof paragraphSchema>;

/**
 * How a text box sizes itself (design §9.3), as Figma's text boxes:
 * - `auto` (Largura automática): the box takes the size of the text, with
 *   no wrapping (only explicit line breaks); it grows from its anchor — the
 *   paragraph alignment horizontally, `verticalAlign` vertically.
 * - `autoHeight` (Altura automática): the width stays, the text wraps (see
 *   TextWrap) and the height takes the text's; it grows from the
 *   `verticalAlign` anchor.
 * - `fixed` (Tamanho fixo): the box keeps its size and the text wraps;
 *   text taller than the box is an `overflow` warning.
 * A document saved before this option has no `box`: it reads as `fixed`,
 * which is how those texts were laid out. New texts (the editor) start as
 * `auto` with `wrap: char`.
 */
export const textBoxSchema = z.enum(['fixed', 'auto', 'autoHeight']);
export type TextBox = z.infer<typeof textBoxSchema>;

/**
 * Where a fixed box breaks lines: `word` between words (a word wider than
 * the box sticks out, with an `overflow` warning), `char` at any character.
 */
export const textWrapSchema = z.enum(['word', 'char']);
export type TextWrap = z.infer<typeof textWrapSchema>;

export const textContentSchema = z.object({
  style: textStyleSchema,
  paragraphs: z.array(paragraphSchema).min(1).max(200),
  verticalAlign: z.enum(['top', 'middle', 'bottom']).default('top'),
});
export type TextContent = z.infer<typeof textContentSchema>;

// ---------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------

const common = {
  id: z.string().min(1).max(64),
  name: z.string().max(120).default(''),
  x: finite,
  y: finite,
  width: nonNegative,
  height: nonNegative,
  rotation: finite.default(0),
  opacity: opacity.default(1),
  hidden: z.boolean().default(false),
  locked: z.boolean().default(false),
  /** Editor warnings ignored for this element, by code ("signature", …). Omitted = none. */
  ignoredWarnings: z.array(z.string().min(1).max(40)).max(20).optional(),
};

/**
 * Look of an element's box (text and group; images and four-sided
 * polygons take only the rounding). Every field optional: absent = none,
 * so older documents read the same.
 * - `background` / `border`: drawn behind the content, on the box (an
 *   automatic text box: the text's own box; an automatic group: the box
 *   around its items) — the border centered on its edge.
 * - `radius`: rounded corners (pt), of the background, the border and the
 *   clip; at most half the smaller side.
 * - `clip`: what passes the box is cut off (Recortar conteúdo; the editor offers it only on a fixed group).
 * - `padding`: room between the box and the content (Margem interna).
 */
const boxLook = {
  background: fillSchema.nullable().optional(),
  border: strokeSchema.nullable().optional(),
  radius: nonNegative.max(1000).optional(),
  clip: z.boolean().optional(),
  padding: nonNegative.max(500).optional(),
};
export interface BoxLook {
  background?: Fill | null;
  border?: Stroke | null;
  radius?: number;
  clip?: boolean;
  padding?: number;
}

/**
 * How a group sizes itself (design §9.3), as the text boxes:
 * - `auto` (Ajustar ao conteúdo): the box always wraps its items plus the
 *   padding — moving or resizing an item moves the box, and in the PDF it
 *   follows the texts' real size;
 * - `fixed` (Tamanho fixo): the box keeps its size (items may stick out,
 *   or be cut with `clip`).
 * A group saved before this option has no `box`: it reads as `fixed`, as
 * groups behaved. New groups start as `auto`.
 */
export const groupBoxSchema = z.enum(['fixed', 'auto']);
export type GroupBox = z.infer<typeof groupBoxSchema>;

export const imageFitSchema = z.enum(['cover', 'contain', 'stretch']);
export type ImageFit = z.infer<typeof imageFitSchema>;

const textElementSchema = z.object({
  ...common,
  type: z.literal('text'),
  ...textContentSchema.shape,
  ...boxLook,
  box: textBoxSchema.default('fixed'),
  wrap: textWrapSchema.default('word'),
  /**
   * Variable size: in a fixed box, the text is scaled (font sizes, spacing
   * and indents together) to fill the box — bigger box, bigger text. The
   * font sizes stored are the proportions between the stretches. Absent = no.
   */
  fitText: z.boolean().optional(),
});

const imageElementSchema = z.object({
  ...common,
  type: z.literal('image'),
  assetId: z.string().min(1).max(64),
  fit: imageFitSchema.default('contain'),
  keepAspect: z.boolean().default(true),
  /** Mirrored left↔right / top↔bottom inside its box (absent = no). */
  flipX: z.boolean().optional(),
  flipY: z.boolean().optional(),
  /** Rounded corners (pt) of the box; the image is cut to them. */
  radius: boxLook.radius,
});

const pointSchema = z.object({ x: finite, y: finite });

const lineElementSchema = z.object({
  ...common,
  type: z.literal('line'),
  /** Relative to the element's top-left corner. */
  from: pointSchema,
  to: pointSchema,
  stroke: strokeSchema,
});

const ellipseElementSchema = z.object({
  ...common,
  type: z.literal('ellipse'),
  fill: fillSchema.nullable().default(null),
  stroke: strokeSchema.nullable().default(null),
});

const polygonElementSchema = z.object({
  ...common,
  type: z.literal('polygon'),
  sides: z.number().int().min(3).max(20),
  /** Resizing by the corners keeps the proportion (Shift inverts); absent in older documents = no. */
  keepAspect: z.boolean().default(false),
  fill: fillSchema.nullable().default(null),
  stroke: strokeSchema.nullable().default(null),
  /** Rounded corners (pt): only for four sides (a rectangle). */
  radius: boxLook.radius,
});

const bordersSchema = z.object({
  top: strokeSchema.nullable().optional(),
  right: strokeSchema.nullable().optional(),
  bottom: strokeSchema.nullable().optional(),
  left: strokeSchema.nullable().optional(),
});
export type Borders = z.infer<typeof bordersSchema>;

const cellSchema = z.object({
  row: z.number().int().min(0),
  col: z.number().int().min(0),
  rowSpan: z.number().int().min(1).default(1),
  colSpan: z.number().int().min(1).default(1),
  /** Omitted = the table's default style and a single empty paragraph. */
  content: textContentSchema.optional(),
  padding: nonNegative.optional(),
  fill: fillSchema.nullable().optional(),
  /** Omitted side = the table's default border; null = no border. */
  borders: bordersSchema.optional(),
});
export type TableCell = z.infer<typeof cellSchema>;

const tableElementSchema = z.object({
  ...common,
  type: z.literal('table'),
  columns: z.array(finite.min(1)).min(1).max(50),
  /** Minimum heights; a row grows when its content needs more room. */
  rows: z.array(finite.min(1)).min(1).max(200),
  cells: z.array(cellSchema).max(5000),
  padding: nonNegative.default(4),
  border: strokeSchema.nullable().default(null),
  /** Default text style of the cells. */
  style: textStyleSchema,
});

export interface GroupElement extends ElementCommon, BoxLook {
  type: 'group';
  box: GroupBox;
  children: Element[];
}

interface ElementCommon {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  hidden: boolean;
  locked: boolean;
  ignoredWarnings?: string[];
}

export type TextElement = z.infer<typeof textElementSchema>;
export type ImageElement = z.infer<typeof imageElementSchema>;
export type LineElement = z.infer<typeof lineElementSchema>;
export type EllipseElement = z.infer<typeof ellipseElementSchema>;
export type PolygonElement = z.infer<typeof polygonElementSchema>;
export type TableElement = z.infer<typeof tableElementSchema>;
export type Element =
  | TextElement
  | ImageElement
  | LineElement
  | EllipseElement
  | PolygonElement
  | TableElement
  | GroupElement;

// Recursive (groups contain elements). The input type differs from the
// output one because of the defaults, hence the `z.ZodType<Element, unknown>`.
export const elementSchema: z.ZodType<Element, unknown> = z.lazy(() =>
  z.discriminatedUnion('type', [
    textElementSchema,
    imageElementSchema,
    lineElementSchema,
    ellipseElementSchema,
    polygonElementSchema,
    tableElementSchema,
    z.object({
      ...common,
      ...boxLook,
      type: z.literal('group'),
      box: groupBoxSchema.default('fixed'),
      children: z.array(elementSchema).max(LIMITS.elementsPerPage),
    }),
  ])
) as z.ZodType<Element, unknown>;

// ---------------------------------------------------------------------
// Variables (design §9.3)
// ---------------------------------------------------------------------

export const variableFormatSchema = z.enum(['raw', 'upper', 'lower', 'name', 'date_long', 'date_short', 'number']);
export type VariableFormat = z.infer<typeof variableFormatSchema>;

export const ifEmptySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('default'), value: z.string().max(2000) }),
  z.object({ kind: z.literal('problem') }),
]);
export type IfEmpty = z.infer<typeof ifEmptySchema>;

export const variableSchema = z.object({
  name: z.string().regex(VARIABLE_NAME, 'nome em minusculas_com_underline'),
  label: z.string().max(120).default(''),
  source: z.discriminatedUnion('kind', [
    /** Spreadsheet column, matched by normalized header. */
    z.object({ kind: z.literal('column'), column: z.string().min(1).max(200) }),
    z.object({ kind: z.literal('fixed'), value: z.string().max(2000) }),
    /** Free text with {other_variables}. */
    z.object({ kind: z.literal('composition'), template: z.string().max(2000) }),
  ]),
  format: variableFormatSchema.default('raw'),
  ifEmpty: ifEmptySchema.default({ kind: 'problem' }),
});
export type CustomVariable = z.infer<typeof variableSchema>;

// ---------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------

export const pageSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().max(120).default(''),
  background: z.object({ assetId: z.string().min(1).max(64), fit: imageFitSchema.default('cover') }).nullable().default(null),
  elements: z.array(elementSchema).max(LIMITS.elementsPerPage),
});
export type Page = z.infer<typeof pageSchema>;

export const documentSchema = z
  .object({
    schemaVersion: z.literal(TEMPLATE_SCHEMA_VERSION),
    pageSize: z.enum(['A4_LANDSCAPE', 'A4_PORTRAIT']).default('A4_LANDSCAPE'),
    variables: z.array(variableSchema).max(200).default([]),
    /** Value used when a system variable comes empty (e.g. edition without city). */
    systemDefaults: z.record(z.string(), z.string().max(2000)).default({}),
    pages: z.array(pageSchema).min(1).max(LIMITS.pages),
  })
  .superRefine((doc, ctx) => {
    const ids = new Set<string>();
    doc.pages.forEach((page, p) => {
      let count = 0;
      const visit = (elements: Element[], depth: number, path: (string | number)[]) => {
        if (depth > LIMITS.nesting) {
          ctx.addIssue({ code: 'custom', path, message: `grupos aninhados demais (máximo ${LIMITS.nesting})` });
          return;
        }
        elements.forEach((el, i) => {
          count += 1;
          if (ids.has(el.id)) ctx.addIssue({ code: 'custom', path: [...path, i, 'id'], message: `id repetido: ${el.id}` });
          ids.add(el.id);
          if (el.type === 'group') visit(el.children, depth + 1, [...path, i, 'children']);
          if (el.type === 'table') checkTable(el, [...path, i], ctx);
        });
      };
      visit(page.elements, 0, ['pages', p, 'elements']);
      if (count > LIMITS.elementsPerPage) {
        ctx.addIssue({ code: 'custom', path: ['pages', p], message: `até ${LIMITS.elementsPerPage} elementos por página` });
      }
    });
    const names = new Set<string>();
    doc.variables.forEach((v, i) => {
      if (names.has(v.name)) ctx.addIssue({ code: 'custom', path: ['variables', i, 'name'], message: `variável repetida: ${v.name}` });
      names.add(v.name);
    });
  });

export type TemplateDocument = z.infer<typeof documentSchema>;
/** What a client sends (defaults may be omitted). */
export type TemplateDocumentInput = z.input<typeof documentSchema>;

function checkTable(table: TableElement, path: (string | number)[], ctx: z.RefinementCtx): void {
  const taken = new Set<string>();
  table.cells.forEach((cell, i) => {
    if (cell.row + cell.rowSpan > table.rows.length || cell.col + cell.colSpan > table.columns.length) {
      ctx.addIssue({ code: 'custom', path: [...path, 'cells', i], message: 'célula fora da tabela' });
      return;
    }
    for (let r = cell.row; r < cell.row + cell.rowSpan; r++) {
      for (let c = cell.col; c < cell.col + cell.colSpan; c++) {
        const key = `${r}:${c}`;
        if (taken.has(key)) ctx.addIssue({ code: 'custom', path: [...path, 'cells', i], message: 'células sobrepostas' });
        taken.add(key);
      }
    }
  });
}

export interface SchemaProblem {
  path: string;
  message: string;
}

/** Validates (and fills the defaults of) a document. */
export function parseDocument(input: unknown): { ok: true; document: TemplateDocument } | { ok: false; problems: SchemaProblem[] } {
  const result = documentSchema.safeParse(input);
  if (result.success) return { ok: true, document: result.data };
  return {
    ok: false,
    problems: result.error.issues.slice(0, 50).map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    })),
  };
}

export function pageDimensions(doc: Pick<TemplateDocument, 'pageSize'>): { width: number; height: number } {
  return PAGE_SIZES[doc.pageSize];
}

/** Calls `fn` for every element of the document, groups included (depth first). */
export function forEachElement(doc: TemplateDocument, fn: (el: Element, page: Page) => void): void {
  const visit = (elements: Element[], page: Page) => {
    for (const el of elements) {
      fn(el, page);
      if (el.type === 'group') visit(el.children, page);
    }
  };
  for (const page of doc.pages) visit(page.elements, page);
}

/** Every text content of the document: text elements and table cells. */
export function forEachTextContent(
  doc: TemplateDocument,
  fn: (content: TextContent, el: TextElement | TableElement) => void
): void {
  forEachElement(doc, (el) => {
    if (el.type === 'text') fn(el, el);
    if (el.type === 'table') {
      for (const cell of el.cells) if (cell.content) fn(cell.content, el);
    }
  });
}
