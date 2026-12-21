// Built-in presets (design §5.6) and validation of a configuration that
// arrives as untrusted JSON (API body, stored preset).

import type { NamingRule, PageRef, PageRule, SplitConfig, SplitMode } from './types.js';

export const DEFAULT_SPLIT_CONFIG: SplitConfig = {
  rules: [],
  mode: { kind: 'single' },
  output: 'zip',
  naming: { kind: 'recognize' },
};

/**
 * "Retorno Certisign": the Certisign block at the end is attached after
 * every file (no file of its own); one certificate per file (or every N
 * pages, for templates with N sheets); ZIP; named after student and course.
 */
export function certisignPreset(sheets = 1): SplitConfig {
  return {
    rules: [{ select: { kind: 'detected', detector: 'certisign-tail' }, role: 'attach', ownFile: false, position: 'after' }],
    mode: sheets > 1 ? { kind: 'everyN', n: sheets } : { kind: 'single' },
    output: 'zip',
    naming: { kind: 'recognize' },
  };
}

export interface BuiltinPreset {
  id: string;
  label: string;
  description: string;
  /** Number of sheets per certificate: asked on screen when `askSheets`. */
  askSheets: boolean;
  build: (sheets: number) => SplitConfig;
}

export const BUILTIN_PRESETS: BuiltinPreset[] = [
  {
    id: 'certisign',
    label: 'Retorno Certisign',
    description: 'Anexa o bloco final do Certisign (protocolo + QR Code) a cada certificado; um arquivo por página.',
    askSheets: false,
    build: () => certisignPreset(1),
  },
  {
    id: 'certisign-n',
    label: 'Retorno Certisign — template de N folhas',
    description: 'Igual ao anterior, para certificados com mais de uma folha.',
    askSheets: true,
    build: (sheets) => certisignPreset(sheets),
  },
];

function isPageRef(value: unknown): value is PageRef {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 1;
  return typeof value === 'string' && /^last(-\d+)?$/.test(value);
}

function parseRule(value: unknown, i: number): PageRule | string {
  if (!value || typeof value !== 'object') return `regra ${i + 1}: inválida`;
  const v = value as Record<string, unknown>;
  const role = v.role;
  if (role !== 'split' && role !== 'exclude' && role !== 'attach') return `regra ${i + 1}: papel inválido`;
  const select = v.select as Record<string, unknown> | undefined;
  let parsedSelect: PageRule['select'];
  if (select?.kind === 'pages') {
    if (!isPageRef(select.from) || (select.to !== undefined && !isPageRef(select.to))) {
      return `regra ${i + 1}: páginas inválidas`;
    }
    parsedSelect = select.to === undefined ? { kind: 'pages', from: select.from } : { kind: 'pages', from: select.from, to: select.to as PageRef };
  } else if (select?.kind === 'detected' && select.detector === 'certisign-tail') {
    parsedSelect = { kind: 'detected', detector: 'certisign-tail' };
  } else {
    return `regra ${i + 1}: seleção de páginas inválida`;
  }
  const rule: PageRule = { select: parsedSelect, role };
  if (role === 'attach') {
    rule.ownFile = v.ownFile === true;
    rule.position = v.position === 'before' ? 'before' : 'after';
  }
  return rule;
}

function parseMode(value: unknown): SplitMode | string {
  const v = (value ?? {}) as Record<string, unknown>;
  if (v.kind === 'single') return { kind: 'single' };
  if (v.kind === 'everyN') {
    const n = Number(v.n);
    return Number.isInteger(n) && n >= 1 ? { kind: 'everyN', n } : 'modo "a cada N páginas": N inválido';
  }
  if (v.kind === 'ranges') {
    return typeof v.ranges === 'string' ? { kind: 'ranges', ranges: v.ranges } : 'modo "intervalos": informe os intervalos';
  }
  return 'modo de divisão inválido';
}

function parseNaming(value: unknown): NamingRule | string {
  const v = (value ?? {}) as Record<string, unknown>;
  if (v.kind === 'recognize') return { kind: 'recognize' };
  if (v.kind === 'pages') return { kind: 'pages' };
  if (v.kind === 'pattern') {
    const pattern = typeof v.pattern === 'string' ? v.pattern.trim() : '';
    return pattern ? { kind: 'pattern', pattern } : 'padrão de nome vazio';
  }
  return 'regra de nomes inválida';
}

/** Validates a configuration received as JSON. */
export function parseSplitConfig(value: unknown): { config: SplitConfig } | { error: string } {
  if (!value || typeof value !== 'object') return { error: 'configuração inválida' };
  const v = value as Record<string, unknown>;
  if (!Array.isArray(v.rules)) return { error: 'configuração inválida: "rules" precisa ser uma lista' };
  if (v.rules.length > 10_000) return { error: 'configuração inválida: regras demais' };

  const rules: PageRule[] = [];
  for (let i = 0; i < v.rules.length; i += 1) {
    const rule = parseRule(v.rules[i], i);
    if (typeof rule === 'string') return { error: rule };
    rules.push(rule);
  }
  const mode = parseMode(v.mode);
  if (typeof mode === 'string') return { error: mode };
  const naming = parseNaming(v.naming);
  if (typeof naming === 'string') return { error: naming };
  if (v.output !== 'zip' && v.output !== 'single') return { error: 'saída inválida (use "zip" ou "single")' };

  return { config: { rules, mode, output: v.output, naming } };
}
