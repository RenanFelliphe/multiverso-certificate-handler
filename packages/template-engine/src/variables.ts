// variables.ts
// Variables and dynamic text (docs/templates/design.md §9).
//
// System variables come filled by the caller (the API reads them from the
// database). Custom variables are defined in the document, with one of
// three sources: a spreadsheet column (header compared without accents,
// case or spacing), a fixed value, or a composition of other variables.
//
// Only the variables the document actually uses (in a text or a table
// cell, directly or through a composition) are resolved and can raise a
// problem.

import { formatPersonName } from './names';
import type { CustomVariable, TemplateDocument, VariableFormat } from './schema';
import { forEachTextContent } from './schema';

export interface SystemVariable {
  name: string;
  label: string;
  example: string;
}

/** design §9.1 — always available; names can't be reused by custom variables. */
export const SYSTEM_VARIABLES: readonly SystemVariable[] = [
  { name: 'nome', label: 'Nome do aluno', example: 'Cláudia Cristina da Silva' },
  { name: 'curso', label: 'Curso', example: 'Inteligência Artificial para Educadores' },
  { name: 'carga_horaria', label: 'Carga horária', example: '8' },
  { name: 'data_conclusao', label: 'Data de conclusão', example: '7 de agosto de 2026' },
  { name: 'codigo_verificacao', label: 'Código de verificação', example: '7KQ2-M9XA' },
  { name: 'numero_registro', label: 'Número de registro', example: '0042/2026' },
  { name: 'edicao', label: 'Edição', example: 'Turma Nov/2026' },
  { name: 'edicao_inicio', label: 'Início da edição', example: '1 de novembro de 2026' },
  { name: 'edicao_fim', label: 'Fim da edição', example: '30 de novembro de 2026' },
  { name: 'edicao_periodo', label: 'Período da edição', example: '1 a 30 de novembro de 2026' },
  // the edition's days or interval (courseDatesText), in two formats
  { name: 'edicao_data', label: 'Data/Duração (por extenso)', example: 'dias 04, 11 e 18 de novembro de 2026' },
  { name: 'edicao_data_numerica', label: 'Data/Duração (DD/MM/AAAA)', example: 'dias 04/11/2026, 11/11/2026 e 18/11/2026' },
  { name: 'data_emissao', label: 'Data de emissão (geração do lote)', example: '15 de dezembro de 2026' },
  { name: 'edicao_cidade', label: 'Cidade da edição', example: 'Cataguases' },
  { name: 'edicao_modalidade', label: 'Modalidade da edição', example: 'Online ao vivo' },
  { name: 'edicao_instrutores', label: 'Instrutores da edição', example: 'Ana Lima e João Souza' },
  { name: 'aluno_email', label: 'E-mail do aluno', example: 'claudia@exemplo.com' },
  { name: 'aluno_cidade', label: 'Cidade do aluno', example: 'Cataguases' },
  { name: 'aluno_uf', label: 'UF do aluno', example: 'MG' },
];

const SYSTEM_NAMES = new Set(SYSTEM_VARIABLES.map((v) => v.name));

export function isSystemVariable(name: string): boolean {
  return SYSTEM_NAMES.has(name);
}

/** Example values of the system variables (editor preview). */
export function exampleSystemValues(): Record<string, string> {
  return Object.fromEntries(SYSTEM_VARIABLES.map((v) => [v.name, v.example]));
}

/** Long values used to check, before publishing, that boxes still fit (§9.4). */
export function longSystemValues(): Record<string, string> {
  return {
    ...exampleSystemValues(),
    nome: 'Maria Aparecida dos Santos Cavalcante de Albuquerque Figueiredo',
    curso: 'Formação Continuada em Inteligência Artificial Generativa Aplicada à Educação Básica',
    carga_horaria: '120',
    data_conclusao: '30 de setembro de 2026',
    edicao: 'Turma Especial de Setembro/2026 — Noite',
    edicao_data: 'dias 26 e 28 de novembro e 01, 03, 05 e 08 de dezembro de 2026',
    edicao_data_numerica: 'dias 26/11/2026, 28/11/2026, 01/12/2026, 03/12/2026, 05/12/2026 e 08/12/2026',
    data_emissao: '30 de setembro de 2026',
  };
}

/**
 * Variables written to sit mid-sentence ("…ministrado nos dias 04 e 11…"):
 * they start with a lowercase letter, made uppercase where they open a
 * paragraph or follow the end of a sentence (text.ts).
 */
export const SENTENCE_CASE_VARIABLES: ReadonlySet<string> = new Set(['edicao_data', 'edicao_data_numerica']);

// ---------------------------------------------------------------------
// Formats
// ---------------------------------------------------------------------

const MONTHS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

/** "2026-08-07" or "07/08/2026" (day first) → [y, m, d]; null otherwise. */
export function parseDateValue(value: string): [number, number, number] | null {
  const t = value.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(t);
  let y: number, mo: number, d: number;
  if (m) {
    [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t))) {
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else {
    return null;
  }
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return [y, mo, d];
}

/** [2026, 8, 7] → "7 de agosto de 2026". */
export function longDate([y, m, d]: [number, number, number]): string {
  return `${d} de ${MONTHS[m - 1]} de ${y}`;
}

/** Period of an edition: "1 a 30 de novembro de 2026", "28 de outubro a 3 de novembro de 2026"… */
export function longPeriod(start: [number, number, number], end: [number, number, number]): string {
  if (start.join() === end.join()) return longDate(start);
  if (start[0] !== end[0]) return `${longDate(start)} a ${longDate(end)}`;
  if (start[1] !== end[1]) return `${start[2]} de ${MONTHS[start[1] - 1]} a ${longDate(end)}`;
  return `${start[2]} a ${longDate(end)}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

export type DateParts = [number, number, number];

/** When an edition happens (design §9.1): chosen days, or an interval. */
export type CourseDates = { mode: 'days'; days: DateParts[] } | { mode: 'interval'; start: DateParts; end: DateParts };

/** "a", "a e b", "a, b e c". */
function listPt(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;
}

const sameDay = (a: DateParts, b: DateParts) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const compareDays = (a: DateParts, b: DateParts) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const numeric = ([y, m, d]: DateParts) => `${pad(d)}/${pad(m)}/${y}`;
const longPadded = ([y, m, d]: DateParts) => `${pad(d)} de ${MONTHS[m - 1]} de ${y}`;

/**
 * The phrase of the edition's dates, lowercase (it sits mid-sentence):
 *   days:      "dia 17 de janeiro de 2026", "dias 04, 11 e 18 de dezembro de 2026",
 *              "dias 28 de novembro e 02 de dezembro de 2026",
 *              "dias 30 de dezembro de 2026 e 02 de janeiro de 2027"
 *   interval:  "entre os dias 21 e 25 de março de 2026",
 *              "entre os dias 28 de novembro e 02 de dezembro de 2026",
 *              "entre os dias 30 de dezembro de 2026 e 02 de janeiro de 2027"
 * `numeric`: every date as DD/MM/AAAA ("dias 04/12/2026 e 11/12/2026").
 * Null without any day.
 */
export function courseDatesText(dates: CourseDates, format: 'long' | 'numeric' = 'long'): string | null {
  if (dates.mode === 'interval') {
    const [start, end] = compareDays(dates.start, dates.end) <= 0 ? [dates.start, dates.end] : [dates.end, dates.start];
    if (sameDay(start, end)) return `dia ${format === 'numeric' ? numeric(start) : longPadded(start)}`;
    if (format === 'numeric') return `entre os dias ${numeric(start)} e ${numeric(end)}`;
    const [y1, m1, d1] = start;
    const [y2, m2, d2] = end;
    if (y1 !== y2) return `entre os dias ${longPadded(start)} e ${longPadded(end)}`;
    if (m1 !== m2) return `entre os dias ${pad(d1)} de ${MONTHS[m1 - 1]} e ${pad(d2)} de ${MONTHS[m2 - 1]} de ${y2}`;
    return `entre os dias ${pad(d1)} e ${pad(d2)} de ${MONTHS[m1 - 1]} de ${y1}`;
  }
  const days = [...dates.days].sort(compareDays).filter((d, i, all) => i === 0 || !sameDay(d, all[i - 1]));
  if (days.length === 0) return null;
  if (days.length === 1) return `dia ${format === 'numeric' ? numeric(days[0]) : longPadded(days[0])}`;
  if (format === 'numeric') return `dias ${listPt(days.map(numeric))}`;
  // grouped by year, then month: the month after its days, the year after its months
  const years: { year: number; months: { month: number; days: number[] }[] }[] = [];
  for (const [y, m, d] of days) {
    let year = years[years.length - 1];
    if (!year || year.year !== y) years.push((year = { year: y, months: [] }));
    let month = year.months[year.months.length - 1];
    if (!month || month.month !== m) year.months.push((month = { month: m, days: [] }));
    month.days.push(d);
  }
  const phrase = years.map((y) => `${listPt(y.months.map((m) => `${listPt(m.days.map(pad))} de ${MONTHS[m.month - 1]}`))} de ${y.year}`);
  return `dias ${listPt(phrase)}`;
}

function formatNumberText(value: string): string | null {
  const t = value.trim().replace(/\s/g, '');
  let normalized = t;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) normalized = t.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d+,\d+$/.test(t)) normalized = t.replace(',', '.');
  else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) normalized = t.replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  return Number(normalized).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
}

/** Applies a format. Values that don't fit the format (a date that isn't one) stay as they came. */
export function formatValue(value: string, format: VariableFormat): string {
  switch (format) {
    case 'raw':
      return value;
    case 'upper':
      return value.toLocaleUpperCase('pt-BR');
    case 'lower':
      return value.toLocaleLowerCase('pt-BR');
    case 'name':
      return formatPersonName(value) || value;
    case 'date_long': {
      const date = parseDateValue(value);
      return date ? longDate(date) : value;
    }
    case 'date_short': {
      const date = parseDateValue(value);
      return date ? `${pad(date[2])}/${pad(date[1])}/${date[0]}` : value;
    }
    case 'number':
      return formatNumberText(value) ?? value;
  }
}

/** Header comparison key: no accents, no case, no spaces or punctuation. */
export function headerKey(header: string): string {
  return String(header ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const REFERENCE = /\{([a-z][a-z0-9_]*)\}/g;

/** Variables referenced by a composition text. */
export function compositionReferences(template: string): string[] {
  return [...template.matchAll(REFERENCE)].map((m) => m[1]);
}

// ---------------------------------------------------------------------
// What the document uses
// ---------------------------------------------------------------------

/** Variables placed directly in texts and table cells. */
export function placedVariables(doc: TemplateDocument): Set<string> {
  const used = new Set<string>();
  forEachTextContent(doc, (content) => {
    for (const paragraph of content.paragraphs) {
      for (const run of paragraph.runs) if ('variable' in run) used.add(run.variable);
    }
  });
  return used;
}

/** Placed variables plus everything their compositions reference (transitively). */
export function usedVariables(doc: TemplateDocument): Set<string> {
  const custom = new Map(doc.variables.map((v) => [v.name, v]));
  const used = new Set<string>();
  const visit = (name: string) => {
    if (used.has(name)) return;
    used.add(name);
    const v = custom.get(name);
    if (v?.source.kind === 'composition') compositionReferences(v.source.template).forEach(visit);
  };
  placedVariables(doc).forEach(visit);
  return used;
}

export interface VariableIssue {
  variable: string;
  code: 'unknown' | 'reserved' | 'cycle';
  message: string;
}

/** Static problems of the variable definitions (blocking for publish). */
export function checkVariables(doc: TemplateDocument): VariableIssue[] {
  const issues: VariableIssue[] = [];
  const custom = new Map<string, CustomVariable>();
  for (const v of doc.variables) {
    if (isSystemVariable(v.name)) {
      issues.push({ variable: v.name, code: 'reserved', message: `{${v.name}} é uma variável do sistema; escolha outro nome` });
    } else {
      custom.set(v.name, v);
    }
  }
  const exists = (name: string) => isSystemVariable(name) || custom.has(name);

  for (const name of placedVariables(doc)) {
    if (!exists(name)) issues.push({ variable: name, code: 'unknown', message: `a variável {${name}} não existe` });
  }
  for (const v of custom.values()) {
    if (v.source.kind !== 'composition') continue;
    for (const ref of compositionReferences(v.source.template)) {
      if (!exists(ref)) issues.push({ variable: v.name, code: 'unknown', message: `{${v.name}} usa {${ref}}, que não existe` });
    }
  }

  // Cycles: depth-first search over compositions.
  const state = new Map<string, 'visiting' | 'done'>();
  const reported = new Set<string>();
  const visit = (name: string, stack: string[]): void => {
    const v = custom.get(name);
    if (!v || v.source.kind !== 'composition') return;
    if (state.get(name) === 'done') return;
    if (state.get(name) === 'visiting') {
      const cycle = [...stack.slice(stack.indexOf(name)), name];
      const key = [...cycle].sort().join(',');
      if (!reported.has(key)) {
        reported.add(key);
        issues.push({ variable: name, code: 'cycle', message: `referência circular: ${cycle.map((n) => `{${n}}`).join(' → ')}` });
      }
      return;
    }
    state.set(name, 'visiting');
    for (const ref of compositionReferences(v.source.template)) visit(ref, [...stack, name]);
    state.set(name, 'done');
  };
  for (const name of custom.keys()) visit(name, []);
  return issues;
}

export interface RequiredColumn {
  variable: string;
  column: string;
  /** Has a default value: an empty or missing column doesn't block. */
  optional: boolean;
}

/** Spreadsheet columns the template needs (design §9.2, import check). */
export function requiredColumns(doc: TemplateDocument): RequiredColumn[] {
  const used = usedVariables(doc);
  return doc.variables
    .filter((v) => used.has(v.name) && v.source.kind === 'column' && !isSystemVariable(v.name))
    .map((v) => ({
      variable: v.name,
      column: (v.source as { column: string }).column,
      optional: v.ifEmpty.kind === 'default',
    }));
}

// ---------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------

export interface VariableInput {
  /** System variable values (null/undefined/'' = empty). */
  system: Record<string, string | null | undefined>;
  /** The spreadsheet row ({ header: value }), for column variables. */
  row?: Record<string, unknown> | null;
}

export interface VariableProblem {
  variable: string;
  code: 'missing_column' | 'empty' | 'unknown' | 'cycle';
  message: string;
}

export interface ResolvedVariables {
  /** Final printed value of every used variable that could be resolved. */
  values: Record<string, string>;
  problems: VariableProblem[];
}

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === '';

/**
 * Resolves the values of the variables placed in the document. A variable
 * used only inside a composition is the composition's concern: its problem
 * shows up only when the composition has no default of its own.
 */
export function resolveVariables(doc: TemplateDocument, input: VariableInput): ResolvedVariables {
  const custom = new Map(doc.variables.filter((v) => !isSystemVariable(v.name)).map((v) => [v.name, v]));
  const rowByKey = new Map<string, unknown>();
  for (const [header, value] of Object.entries(input.row ?? {})) {
    const key = headerKey(header);
    if (!rowByKey.has(key)) rowByKey.set(key, value);
  }

  const values: Record<string, string> = {};
  const failures = new Map<string, VariableProblem>();
  const resolving = new Set<string>();

  const fail = (problem: VariableProblem): VariableProblem => {
    failures.set(problem.variable, problem);
    return problem;
  };

  const resolve = (name: string): string | VariableProblem => {
    if (name in values) return values[name];
    const known = failures.get(name);
    if (known) return known;

    if (isSystemVariable(name)) {
      const value = input.system[name];
      if (!blank(value)) return (values[name] = String(value).trim());
      if (name in doc.systemDefaults) return (values[name] = doc.systemDefaults[name]);
      return fail({ variable: name, code: 'empty', message: `{${name}} está vazia` });
    }

    const v = custom.get(name);
    if (!v) return fail({ variable: name, code: 'unknown', message: `a variável {${name}} não existe` });
    // the cycle is reported by the composition that closes it (not memoized: partial state)
    if (resolving.has(name)) return { variable: name, code: 'cycle', message: `{${name}} tem referência circular` };

    let raw: string | null = null;
    let missingColumn = false;
    if (v.source.kind === 'fixed') {
      raw = v.source.value;
    } else if (v.source.kind === 'column') {
      const key = headerKey(v.source.column);
      if (!rowByKey.has(key)) missingColumn = true;
      else raw = blank(rowByKey.get(key)) ? null : String(rowByKey.get(key)).trim();
    } else {
      resolving.add(name);
      let broken = null as VariableProblem | null;
      raw = v.source.template.replace(REFERENCE, (_m, ref: string) => {
        const value = resolve(ref);
        if (typeof value === 'string') return value;
        broken ??= value;
        return '';
      });
      resolving.delete(name);
      if (broken !== null) {
        if (v.ifEmpty.kind === 'default') return (values[name] = v.ifEmpty.value);
        const inner = broken.message.replace(/^\{[a-z0-9_]+\}:? ?/, '');
        return fail({ variable: name, code: broken.code, message: `{${name}} depende de {${broken.variable}}: ${inner}` });
      }
    }

    if (raw === null || raw.trim() === '') {
      if (v.ifEmpty.kind === 'default') return (values[name] = v.ifEmpty.value);
      if (missingColumn) {
        return fail({
          variable: name,
          code: 'missing_column',
          message: `{${name}}: a planilha não tem a coluna "${(v.source as { column: string }).column}"`,
        });
      }
      return fail({ variable: name, code: 'empty', message: `{${name}} está vazia` });
    }
    return (values[name] = formatValue(raw, v.format));
  };

  const problems: VariableProblem[] = [];
  for (const name of placedVariables(doc)) {
    const result = resolve(name);
    if (typeof result !== 'string') problems.push(result);
  }
  return { values, problems };
}
