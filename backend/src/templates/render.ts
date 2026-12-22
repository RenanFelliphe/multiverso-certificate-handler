// templates/render.ts
// Document + certificate data → PDF.
//
//   prepareCertificate  resolves the variables and lays the document out
//                       for one student; lists what would make the
//                       certificate wrong (text that doesn't fit, empty
//                       variable, missing font or image)
//   renderPdf           draws prepared certificates into ONE PDF (fonts
//                       and images embedded once) — the batch; call it with
//                       a single certificate for a preview or a ZIP entry.

import { PDFDocument } from 'pdf-lib';
import {
  layoutDocument,
  resolveVariables,
  type DocumentLayout,
  type LayoutWarning,
  type TemplateDocument,
  type VariableInput,
} from '@certificados/template-engine';
import { PdfEmbeds, paintPages } from './pdfPainter';
import type { TemplateResources } from './resources';

export interface PreparedCertificate {
  values: Record<string, string>;
  layout: DocumentLayout;
  /** Problems that block printing this certificate (messages for the person). */
  problems: string[];
  /** Non-blocking notes (e.g. a font variant replaced by the regular one). */
  notes: string[];
  pageCount: number;
}

const BLOCKING: LayoutWarning['code'][] = ['overflow', 'missing_variable', 'missing_font', 'missing_asset'];

function describe(w: LayoutWarning, pages: number): string {
  const where = pages > 1 ? ` (página ${w.pageIndex + 1})` : '';
  return `${w.elementName}${where}: ${w.message}`;
}

export function prepareCertificate(doc: TemplateDocument, resources: TemplateResources, data: VariableInput): PreparedCertificate {
  const { values, problems } = resolveVariables(doc, data);
  const layout = layoutDocument(doc, { fonts: resources.fonts, values, assets: resources.assets });
  const blocking = layout.warnings.filter((w) => BLOCKING.includes(w.code));
  return {
    values,
    layout,
    problems: [
      ...problems.map((p) => p.message),
      // an empty variable is already reported above; don't repeat it as "missing value"
      ...blocking
        .filter((w) => w.code !== 'missing_variable' || !problems.length)
        .map((w) => describe(w, doc.pages.length)),
    ],
    notes: layout.warnings.filter((w) => !BLOCKING.includes(w.code)).map((w) => describe(w, doc.pages.length)),
    pageCount: layout.pages.length,
  };
}

/** Every certificate's pages, in order, in a single PDF. */
export async function renderPdf(certificates: PreparedCertificate[], resources: TemplateResources): Promise<Uint8Array> {
  if (certificates.length === 0) throw new Error('nenhum certificado para desenhar');
  const pdf = await PDFDocument.create();
  pdf.setProducer('Certificados Multiverso');
  pdf.setCreator('Certificados Multiverso');
  const embeds = new PdfEmbeds(pdf, resources);
  for (const certificate of certificates) await paintPages(embeds, certificate.layout.pages);
  return pdf.save();
}
