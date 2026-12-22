// planSplit: from the number of pages and the configuration, the list of
// files the split tool will produce. Pure function (no PDF): the browser
// uses it for the live preview and the API to do the work, so the preview
// is always exactly the result (design §8).

import { compactPages, parseRanges, rangeToPages, resolvePageRef } from './pages.js';
import { DETECTORS } from './detect.js';
import type { PageAssignment, PageRef, PageRule, PlannedFile, SplitConfig, SplitPlan } from './types.js';

export interface ResolvedRoles {
  roles: PageAssignment[];
  errors: string[];
}

/** Applies the rules, in order, to every page. Pages without a rule are `split`. */
export function resolveRoles(totalPages: number, rules: PageRule[]): ResolvedRoles {
  const roles: PageAssignment[] = [];
  for (let page = 1; page <= totalPages; page += 1) {
    roles.push({ page, role: 'split', ownFile: false, position: 'after' });
  }
  const errors: string[] = [];

  for (const rule of rules) {
    const { select } = rule;
    if (select.kind === 'detected') {
      errors.push(DETECTORS[select.detector]?.notFound ?? `seleção desconhecida: ${String(select.detector)}`);
      continue;
    }
    const from = resolvePageRef(select.from, totalPages);
    const to = resolvePageRef(select.to ?? select.from, totalPages);
    if (typeof from === 'string' || typeof to === 'string') {
      errors.push(typeof from === 'string' ? from : (to as string));
      continue;
    }
    for (const page of rangeToPages(Math.min(from, to), Math.max(from, to))) {
      roles[page - 1] = {
        page,
        role: rule.role,
        ownFile: rule.role === 'attach' ? rule.ownFile === true : false,
        position: rule.role === 'attach' && rule.position === 'before' ? 'before' : 'after',
      };
    }
  }

  return { roles, errors };
}

/**
 * The inverse of `resolveRoles`: compact rules (one per run of consecutive
 * pages with the same settings) for a per-page assignment, as edited on
 * screen. `split` pages need no rule.
 */
export function rolesToRules(roles: PageAssignment[]): PageRule[] {
  const rules: PageRule[] = [];
  const same = (a: PageAssignment, b: PageAssignment) =>
    a.role === b.role && (a.role !== 'attach' || (a.ownFile === b.ownFile && a.position === b.position));

  let i = 0;
  while (i < roles.length) {
    let j = i;
    while (j + 1 < roles.length && roles[j + 1].page === roles[j].page + 1 && same(roles[i], roles[j + 1])) j += 1;
    const first = roles[i];
    if (first.role !== 'split') {
      const rule: PageRule = { select: { kind: 'pages', from: first.page, to: roles[j].page }, role: first.role };
      if (first.role === 'attach') {
        rule.ownFile = first.ownFile;
        rule.position = first.position;
      }
      rules.push(rule);
    }
    i = j + 1;
  }
  return rules;
}

/**
 * The rules to store in a preset (design §5.6–5.7), from the roles on
 * screen. `relative`: page numbers counted from the end (`last`,
 * `last-1`…), so the preset works on PDFs of other sizes. `tail`: an
 * attached block equal to the detected Certisign block is stored as the
 * detection itself (its size varies from PDF to PDF).
 */
export function rulesForPreset(
  roles: PageAssignment[],
  options: { relative?: boolean; tail?: { from: number; to: number } | null } = {}
): PageRule[] {
  const total = roles.length;
  const ref = (page: number): PageRef => (!options.relative ? page : page === total ? 'last' : `last-${total - page}`);
  return rolesToRules(roles).map((rule) => {
    if (rule.select.kind !== 'pages') return rule;
    const from = rule.select.from as number;
    const to = (rule.select.to ?? rule.select.from) as number;
    if (rule.role === 'attach' && options.tail && from === options.tail.from && to === options.tail.to) {
      return { ...rule, select: { kind: 'detected', detector: 'certisign-tail' } };
    }
    return { ...rule, select: { kind: 'pages', from: ref(from), to: ref(to) } };
  });
}

function labelFor(before: number[], content: number[], after: number[]): string {
  return [before, content, after]
    .filter((part) => part.length > 0)
    .map((part) => compactPages(part))
    .join('+');
}

/**
 * Plans the split. Detected selections (`certisign-tail`) must have been
 * resolved first with `resolveDetections`; otherwise they are reported as
 * errors.
 */
export function planSplit(totalPages: number, config: SplitConfig): SplitPlan {
  const errors: string[] = [];
  const warnings: string[] = [];
  const empty = (roles: PageAssignment[] = []): SplitPlan => ({
    ok: false,
    totalPages,
    roles,
    files: [],
    output: config.output,
    singlePages: [],
    errors,
    warnings,
  });

  if (!Number.isInteger(totalPages) || totalPages < 1) {
    errors.push('o PDF não tem páginas');
    return empty();
  }

  const resolved = resolveRoles(totalPages, config.rules);
  errors.push(...resolved.errors);
  const { roles } = resolved;

  const splitPages = roles.filter((r) => r.role === 'split').map((r) => r.page);
  const attached = roles.filter((r) => r.role === 'attach');
  const before = attached.filter((r) => r.position === 'before').map((r) => r.page);
  const after = attached.filter((r) => r.position === 'after').map((r) => r.page);

  if (splitPages.length === 0) {
    errors.push('marque pelo menos uma página como "Separar"');
  }

  // Groups of content pages, according to the mode.
  const groups: number[][] = [];
  const { mode } = config;
  if (mode.kind === 'single') {
    for (const page of splitPages) groups.push([page]);
  } else if (mode.kind === 'everyN') {
    if (!Number.isInteger(mode.n) || mode.n < 1) {
      errors.push('"a cada N páginas": N precisa ser um número inteiro maior que zero');
    } else {
      for (let i = 0; i < splitPages.length; i += mode.n) groups.push(splitPages.slice(i, i + mode.n));
      const last = groups[groups.length - 1];
      if (last && last.length < mode.n && groups.length > 0) {
        warnings.push(
          `sobraram páginas: o último arquivo (${compactPages(last)}) tem ${last.length} página${last.length === 1 ? '' : 's'}, não ${mode.n}`
        );
      }
    }
  } else if (mode.kind === 'ranges') {
    const parsed = parseRanges(mode.ranges, totalPages);
    errors.push(...parsed.errors);
    const covered = new Set<number>();
    for (const [from, to] of parsed.ranges) {
      const pages = rangeToPages(from, to);
      const notSplit = pages.filter((p) => roles[p - 1].role !== 'split');
      if (notSplit.length > 0) {
        errors.push(
          `o intervalo ${compactPages(pages)} inclui página${notSplit.length === 1 ? '' : 's'} que não ${notSplit.length === 1 ? 'está marcada' : 'estão marcadas'} como "Separar": ${compactPages(notSplit)}`
        );
        continue;
      }
      pages.forEach((p) => covered.add(p));
      groups.push(pages);
    }
    const left = splitPages.filter((p) => !covered.has(p));
    if (parsed.errors.length === 0 && left.length > 0) {
      warnings.push(`páginas fora dos intervalos ficam de fora do resultado: ${compactPages(left)}`);
    }
  } else {
    errors.push('modo de divisão desconhecido');
  }

  if (errors.length > 0) return empty(roles);

  const planned: Omit<PlannedFile, 'n'>[] = groups.map((content) => ({
    pages: [...before, ...content, ...after],
    contentPages: content,
    label: labelFor(before, content, after),
    kind: 'group',
  }));
  for (const r of attached) {
    if (r.ownFile) {
      planned.push({ pages: [r.page], contentPages: [r.page], label: String(r.page), kind: 'attached' });
    }
  }
  // Files follow the order of their content in the source PDF.
  planned.sort((a, b) => a.contentPages[0] - b.contentPages[0]);
  const files: PlannedFile[] = planned.map((f, i) => ({ n: i + 1, ...f }));

  if (files.length === 0) {
    errors.push('a configuração não gera nenhum arquivo');
    return empty(roles);
  }

  return {
    ok: true,
    totalPages,
    roles,
    files,
    output: config.output,
    singlePages: config.output === 'single' ? files.flatMap((f) => f.pages) : [],
    errors,
    warnings,
  };
}
