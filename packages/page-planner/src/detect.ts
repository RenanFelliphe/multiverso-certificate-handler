// Selections detected from the page text (design §5.7). Resolved before
// planSplit, both in the browser (text from pdf.js) and in the API (text
// from pdf-parse): the configuration then only holds plain page ranges.

import type { PageDetector, PageRule, SplitConfig } from './types.js';

/** Uppercase, no accents, single spaces: makes text search robust to extraction quirks. */
export function normalizeForSearch(text: string): string {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const CERTISIGN_MARKER = 'PROTOCOLO DE ASSINATURA';

/**
 * The Certisign block at the end of a signed PDF: from the first page
 * whose text contains "PROTOCOLO DE ASSINATURA" to the last page (the QR
 * Code page has no text, so it counts as part of the block). Its size
 * varies with the number of signatures. Null when the text isn't found.
 */
export function detectCertisignTail(pageTexts: string[]): { from: number; to: number } | null {
  const index = pageTexts.findIndex((text) => normalizeForSearch(text).includes(CERTISIGN_MARKER));
  if (index === -1) return null;
  return { from: index + 1, to: pageTexts.length };
}

export const DETECTORS: Record<
  PageDetector,
  { label: string; detect: (pageTexts: string[]) => { from: number; to: number } | null; notFound: string }
> = {
  'certisign-tail': {
    label: 'bloco final do Certisign',
    detect: detectCertisignTail,
    notFound:
      'o bloco final do Certisign não foi encontrado (nenhuma página com "PROTOCOLO DE ASSINATURA") — marque as páginas finais manualmente',
  },
};

export interface Detection {
  detector: PageDetector;
  label: string;
  /** Null when not found. */
  pages: { from: number; to: number } | null;
}

/**
 * Replaces every detected selection with the pages found in `pageTexts`
 * (one string per page). Detections that find nothing stay in the
 * configuration, so planSplit reports them as errors.
 */
export function resolveDetections(config: SplitConfig, pageTexts: string[]): { config: SplitConfig; detections: Detection[] } {
  const detections: Detection[] = [];
  const rules: PageRule[] = config.rules.map((rule) => {
    if (rule.select.kind !== 'detected') return rule;
    const detector = DETECTORS[rule.select.detector];
    const pages = detector ? detector.detect(pageTexts) : null;
    detections.push({ detector: rule.select.detector, label: detector?.label ?? rule.select.detector, pages });
    return pages ? { ...rule, select: { kind: 'pages', from: pages.from, to: pages.to } } : rule;
  });
  return { config: { ...config, rules }, detections };
}

export function hasDetections(config: SplitConfig): boolean {
  return config.rules.some((rule) => rule.select.kind === 'detected');
}
