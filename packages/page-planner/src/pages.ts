// Page numbers: relative references, compact labels and range lists.

import type { PageRef } from './types.js';

/**
 * Turns a page reference into a 1-based page number, or returns an error
 * message. `'last'` = totalPages, `'last-2'` = totalPages - 2.
 */
export function resolvePageRef(ref: PageRef, totalPages: number): number | string {
  let page: number;
  if (typeof ref === 'number') {
    page = ref;
  } else {
    const match = /^last(?:-(\d+))?$/.exec(String(ref));
    if (!match) return `referência de página inválida: "${String(ref)}"`;
    page = totalPages - (match[1] ? Number(match[1]) : 0);
  }
  if (!Number.isInteger(page) || page < 1 || page > totalPages) {
    return `a página ${describeRef(ref)} não existe (o PDF tem ${totalPages} página${totalPages === 1 ? '' : 's'})`;
  }
  return page;
}

function describeRef(ref: PageRef): string {
  if (typeof ref === 'number') return String(ref);
  if (ref === 'last') return '"última"';
  return `"última-${ref.slice('last-'.length)}"`;
}

/**
 * Compact text for a list of pages, keeping their order:
 * [1,2,3] → "1-3", [1,3] → "1,3", [3,4,9] → "3-4,9". `sep` replaces the
 * comma (file names use "_").
 */
export function compactPages(pages: number[], sep = ','): string {
  const parts: string[] = [];
  let i = 0;
  while (i < pages.length) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j += 1;
    parts.push(j === i ? String(pages[i]) : `${pages[i]}-${pages[j]}`);
    i = j + 1;
  }
  return parts.join(sep);
}

export interface ParsedRanges {
  /** Inclusive [from, to] pairs, in the order written. */
  ranges: [number, number][];
  errors: string[];
}

/**
 * Parses a custom range list like `"1-2, 3, 4-6"` (commas or semicolons).
 * Reports pages outside the PDF, reversed ranges and overlaps.
 */
export function parseRanges(text: string, totalPages: number): ParsedRanges {
  const ranges: [number, number][] = [];
  const errors: string[] = [];
  const tokens = String(text ?? '')
    .split(/[,;]/)
    .map((t) => t.trim())
    .filter((t) => t !== '');

  if (tokens.length === 0) {
    return { ranges, errors: ['informe pelo menos um intervalo (ex.: 1-2, 3, 4-6)'] };
  }

  for (const token of tokens) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(token);
    if (!match) {
      errors.push(`intervalo inválido: "${token}" (use números e hífen, ex.: 4-6)`);
      continue;
    }
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (from > to) {
      errors.push(`intervalo invertido: "${token}" (escreva ${to}-${from})`);
      continue;
    }
    if (from < 1 || to > totalPages) {
      errors.push(`o intervalo "${token}" está fora do PDF (páginas 1 a ${totalPages})`);
      continue;
    }
    ranges.push([from, to]);
  }

  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < sorted.length; i += 1) {
    const [prevFrom, prevTo] = sorted[i - 1];
    const [from, to] = sorted[i];
    if (from <= prevTo) {
      errors.push(
        `os intervalos ${compactPages(rangeToPages(prevFrom, prevTo))} e ${compactPages(rangeToPages(from, to))} se sobrepõem`
      );
    }
  }

  return { ranges, errors };
}

export function rangeToPages(from: number, to: number): number[] {
  const pages: number[] = [];
  for (let p = from; p <= to; p += 1) pages.push(p);
  return pages;
}
