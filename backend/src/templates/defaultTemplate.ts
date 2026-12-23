// templates/defaultTemplate.ts
// The certificate printed until M6 (background template.pdf + texts,
// positions and fonts of config.ts) as a template document: "Certificado
// padrão Multiverso" (docs/templates/design.md §14). Same look; the fixed
// texts became fixed-value variables: {cidade}, {assinante} and
// {cargo_assinante}.
//
// config.ts gives baselines in PDF coordinates (from the bottom of the
// old template page); the document places text boxes by their top, from
// the top of the page. The box is moved up by the distance from the top
// of a line to its baseline, so the first baseline lands where it was.

import fs from 'fs';
import path from 'path';
import fontkit from '@pdf-lib/fontkit';
import {
  documentSchema,
  firstBaselineOffset,
  fontkitMetrics,
  type FontMetrics,
  type TemplateDocument,
} from '@certificados/template-engine';
import config from '../config';
import { BUILTIN_FONT_DIR } from './resources';

export const DEFAULT_TEMPLATE_NAME = 'Certificado padrão Multiverso';

/**
 * Top of the old template page in its own coordinates: the mediabox of
 * template.pdf starts at y = 8.58 and is 595.5 pt tall (checked by the
 * regression test). Baselines in config.ts are measured from that page's
 * origin.
 */
export const LEGACY_PAGE_TOP = 8.579974 + 595.499986;

const hex = ({ r, g, b }: { r: number; g: number; b: number }) =>
  '#' + [r, g, b].map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('');

let metrics: FontMetrics | null = null;
function montserrat(): FontMetrics {
  // Regular and bold share ascent/descent: either one places the baseline.
  metrics ??= fontkitMetrics(
    fontkit.create(fs.readFileSync(path.join(BUILTIN_FONT_DIR, 'Montserrat-Regular.ttf'))) as unknown as Parameters<typeof fontkitMetrics>[0]
  );
  return metrics;
}

/** Top of a box whose first line (size, line height) has its baseline at `legacyY`. */
function topFor(legacyY: number, fontSize: number, lineHeight: number): number {
  return LEGACY_PAGE_TOP - legacyY - firstBaselineOffset(montserrat(), fontSize, lineHeight);
}

/** "Certificamos que {name} concluiu…" → runs, the placeholders in bold. */
function paragraphRuns(template: string) {
  const names: Record<string, string> = { name: 'nome', course: 'curso', hours: 'carga_horaria' };
  return template
    .split(/(\{name\}|\{course\}|\{hours\})/)
    .filter((part) => part !== '')
    .map((part) => {
      const placeholder = /^\{(\w+)\}$/.exec(part);
      return placeholder ? { variable: names[placeholder[1]], style: { bold: true } } : { text: part };
    });
}

/**
 * The default document. `backgroundAssetId`: the template.pdf asset
 * (LOCAL_BACKGROUND_ID for the tool without the database; the
 * template_assets id in the database).
 */
export function buildDefaultDocument(backgroundAssetId: string): TemplateDocument {
  const { paragraph, dateLine, signature } = config;
  const style = (fontSize: number, color: { r: number; g: number; b: number }) => ({
    fontFamily: 'Montserrat',
    fontSize,
    color: hex(color),
  });

  const paragraphLineHeight = paragraph.lineHeight / paragraph.fontSize;
  const dateLineHeight = 1.3;
  const nameLineHeight = signature.lineGap / signature.fontSizeName;
  const roleLineHeight = 1.3;

  return documentSchema.parse({
    schemaVersion: 1,
    pageSize: 'A4_LANDSCAPE',
    variables: [
      { name: 'cidade', label: 'Cidade', source: { kind: 'fixed', value: 'Cataguases' } },
      { name: 'assinante', label: 'Assinante', source: { kind: 'fixed', value: signature.name } },
      { name: 'cargo_assinante', label: 'Cargo do assinante', source: { kind: 'fixed', value: signature.role } },
    ],
    pages: [
      {
        id: 'frente',
        name: 'Frente',
        background: { assetId: backgroundAssetId, fit: 'stretch' },
        elements: [
          {
            id: 'paragrafo',
            name: 'Parágrafo principal',
            type: 'text',
            x: paragraph.x,
            y: topFor(paragraph.y, paragraph.fontSize, paragraphLineHeight),
            width: paragraph.maxWidth,
            // the old limit: up to maxLines lines, more = problem
            height: paragraph.maxLines * paragraph.lineHeight,
            style: style(paragraph.fontSize, paragraph.color),
            box: 'fixed',
            wrap: 'word',
            paragraphs: [{ align: paragraph.align, lineHeight: paragraphLineHeight, runs: paragraphRuns(paragraph.template) }],
          },
          {
            id: 'local-data',
            name: 'Local e data',
            type: 'text',
            x: dateLine.x,
            y: topFor(dateLine.y, dateLine.fontSize, dateLineHeight),
            width: dateLine.maxWidth,
            height: 3 * dateLine.fontSize * dateLineHeight,
            style: style(dateLine.fontSize, dateLine.color),
            box: 'fixed',
            wrap: 'word',
            paragraphs: [
              { align: dateLine.align, lineHeight: dateLineHeight, runs: [{ variable: 'cidade' }, { text: ', ' }, { variable: 'data_conclusao' }] },
            ],
          },
          {
            id: 'assinante',
            name: 'Assinante',
            type: 'text',
            x: signature.x,
            y: topFor(signature.y, signature.fontSizeName, nameLineHeight),
            width: signature.maxWidth,
            height: 2 * signature.lineGap,
            style: { ...style(signature.fontSizeName, signature.color), bold: true },
            box: 'fixed',
            wrap: 'word',
            paragraphs: [{ align: signature.align, lineHeight: nameLineHeight, runs: [{ variable: 'assinante' }] }],
          },
          {
            id: 'cargo',
            name: 'Cargo do assinante',
            type: 'text',
            x: signature.x,
            y: topFor(signature.y - signature.lineGap, signature.fontSizeRole, roleLineHeight),
            width: signature.maxWidth,
            height: 3 * signature.fontSizeRole * roleLineHeight,
            style: style(signature.fontSizeRole, signature.color),
            box: 'fixed',
            wrap: 'word',
            paragraphs: [{ align: signature.align, lineHeight: roleLineHeight, runs: [{ variable: 'cargo_assinante' }] }],
          },
        ],
      },
    ],
  });
}
