// imports/rules.ts
// The rule that decides who receives a certificate, built by the admin
// with the columns of THAT spreadsheet
// (docs/cursos-alunos-dashboards/design.md §12.2–§12.4).
//
//   Rule      = groups joined by OR
//   Group     = conditions joined by AND
//   Condition = column (or average/sum of columns) + test, or
//               "at least N / N% of columns [...] pass a test"
//
// Each row gets one of three results, with the reason:
//   receive  — the rule is true;
//   reject   — the rule is false ("Nota Final: 55 ≤ 60");
//   review   — it couldn't be evaluated (an empty or unreadable cell,
//              except for the "filled"/"empty" tests). Negative operators
//              too: `Status não é um de "Reprovado"` with an empty Status
//              goes to review, never to receive.
//
// Three-valued logic: a group is false as soon as one condition is false,
// unknown when none is false but one is unknown; the rule is true when
// one group is true, unknown when none is true but one is unknown.
//
// No inversion of conditions, no free nesting: negatives are explicit
// operators. Pure functions; validation of rules coming from the client
// included.

import { UserError } from '../errors';
import {
  formatIsoDate,
  formatNumber,
  isEmpty,
  readDate,
  readNumber,
  textKey,
  type Cell,
  type DateOrder,
} from './values';

export type NumberOp = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'ne' | 'between';
export type OptionOp = 'in' | 'not_in' | 'contains';
export type FilledOp = 'filled' | 'empty';
export type DateOp = 'before' | 'after' | 'between' | 'on';

/** Compared value: fixed, another column of the same row, or a date of the edition. */
export type ValueRef =
  | { kind: 'value'; value: number | string }
  | { kind: 'column'; column: string }
  | { kind: 'edition'; which: 'start' | 'end' };

export type CellTest =
  | { type: 'number'; op: NumberOp; value: ValueRef; value2?: ValueRef }
  | { type: 'option'; op: OptionOp; values: string[] }
  | { type: 'filled'; op: FilledOp }
  | { type: 'date'; op: DateOp; value: ValueRef; value2?: ValueRef };

export type Condition =
  | { kind: 'column'; column: string; test: CellTest }
  | { kind: 'avg' | 'sum'; columns: string[]; test: Extract<CellTest, { type: 'number' }> }
  | { kind: 'atLeast'; columns: string[]; amount: number; unit: 'count' | 'percent'; test: CellTest };

export interface RuleGroup {
  conditions: Condition[];
}

export interface SelectionRule {
  groups: RuleGroup[];
}

export type Outcome = 'receive' | 'reject' | 'review';

/** What the evaluator needs from a row. */
export interface RowContext {
  /** The cell of a column, or undefined when the column isn't in the file. */
  cell(column: string): Cell | undefined;
  hasColumn(column: string): boolean;
  dateOrder(column: string): DateOrder | null;
  /** Period of the row's edition, when one was chosen. */
  edition: { startsOn: string; endsOn: string } | null;
}

type Tri = { value: boolean | null; reason: string };

// ---------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------

const NUMBER_SYMBOL: Record<Exclude<NumberOp, 'between'>, string> = {
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  eq: '=',
  ne: '≠',
};
/** The symbol that holds when the comparison fails. */
const NUMBER_NEGATED: Record<Exclude<NumberOp, 'between'>, string> = {
  gt: '≤',
  gte: '<',
  lt: '≥',
  lte: '>',
  eq: '≠',
  ne: '=',
};
const DATE_WORD: Record<Exclude<DateOp, 'between'>, string> = {
  before: 'antes de',
  after: 'depois de',
  on: 'no dia',
};

function quote(text: string): string {
  return `"${text}"`;
}

function refText(ref: ValueRef | undefined, type: 'number' | 'date'): string {
  if (!ref) return '?';
  if (ref.kind === 'column') return ref.column;
  if (ref.kind === 'edition') return ref.which === 'start' ? 'início da edição' : 'fim da edição';
  if (type === 'date') return typeof ref.value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ref.value) ? formatIsoDate(ref.value) : String(ref.value);
  return typeof ref.value === 'number' ? formatNumber(ref.value) : String(ref.value);
}

function listText(values: string[]): string {
  return values.map(quote).join(', ');
}

/** The test without its column: "> 60", "é um de "X"", "preenchida". */
export function testText(test: CellTest, plural = false): string {
  switch (test.type) {
    case 'number':
      return test.op === 'between'
        ? `entre ${refText(test.value, 'number')} e ${refText(test.value2, 'number')}`
        : `${NUMBER_SYMBOL[test.op]} ${refText(test.value, 'number')}`;
    case 'option':
      if (test.op === 'contains') return `contém ${test.values.map(quote).join(' ou ')}`;
      return `${test.op === 'in' ? 'é um de' : 'não é um de'} ${listText(test.values)}`;
    case 'filled':
      return test.op === 'filled' ? (plural ? 'preenchidas' : 'preenchida') : plural ? 'vazias' : 'vazia';
    case 'date':
      return test.op === 'between'
        ? `entre ${refText(test.value, 'date')} e ${refText(test.value2, 'date')}`
        : `${DATE_WORD[test.op]} ${refText(test.value, 'date')}`;
  }
}

function columnsText(columns: string[]): string {
  if (columns.length <= 4) return columns.join(', ');
  return `${columns[0]}, …, ${columns[columns.length - 1]} (${columns.length} colunas)`;
}

export function conditionText(condition: Condition): string {
  switch (condition.kind) {
    case 'column':
      return `${condition.column} ${testText(condition.test)}`;
    case 'avg':
      return `média de ${columnsText(condition.columns)} ${testText(condition.test)}`;
    case 'sum':
      return `soma de ${columnsText(condition.columns)} ${testText(condition.test)}`;
    case 'atLeast': {
      const amount = condition.unit === 'percent' ? `${formatNumber(condition.amount)}%` : formatNumber(condition.amount);
      return `pelo menos ${amount} de ${columnsText(condition.columns)} ${testText(condition.test, true)}`;
    }
  }
}

/** The rule in words, shown live while it is built. */
export function describeRule(rule: SelectionRule | null): string {
  if (!rule || rule.groups.length === 0) return 'Sem regra: todas as linhas recebem (as verificações fixas continuam valendo).';
  const groups = rule.groups.map((g) => g.conditions.map(conditionText).join(' e '));
  if (groups.length === 1) return `Recebe quem atende a: ${groups[0]}.`;
  return `Recebe quem atende a: ${groups.map((g) => `(${g})`).join(' ou ')}.`;
}

// ---------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------

const unknown = (reason: string): Tri => ({ value: null, reason });

function cellProblem(column: string, cell: Cell | undefined, ctx: RowContext): string {
  if (!ctx.hasColumn(column)) return `a coluna "${column}" não está na planilha`;
  return isEmpty(cell) ? `${column} vazia` : `${column} ilegível (${quote((cell as Cell).raw.trim())})`;
}

function resolveNumber(ref: ValueRef | undefined, ctx: RowContext): { ok: true; value: number } | { ok: false; reason: string } {
  if (!ref) return { ok: false, reason: 'valor da condição não informado' };
  if (ref.kind === 'value') {
    return typeof ref.value === 'number' ? { ok: true, value: ref.value } : { ok: false, reason: 'valor da condição inválido' };
  }
  if (ref.kind === 'edition') return { ok: false, reason: 'a data da edição só serve para datas' };
  const cell = ctx.cell(ref.column);
  const n = readNumber(cell);
  return n.ok ? { ok: true, value: n.value } : { ok: false, reason: cellProblem(ref.column, cell, ctx) };
}

function resolveDate(ref: ValueRef | undefined, ctx: RowContext): { ok: true; value: string } | { ok: false; reason: string } {
  if (!ref) return { ok: false, reason: 'data da condição não informada' };
  if (ref.kind === 'value') {
    return typeof ref.value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ref.value)
      ? { ok: true, value: ref.value }
      : { ok: false, reason: 'data da condição inválida' };
  }
  if (ref.kind === 'edition') {
    if (!ctx.edition) return { ok: false, reason: 'escolha a edição para comparar com a data dela' };
    return { ok: true, value: ref.which === 'start' ? ctx.edition.startsOn : ctx.edition.endsOn };
  }
  const cell = ctx.cell(ref.column);
  const d = readDate(cell, ctx.dateOrder(ref.column));
  if (d.ok) return { ok: true, value: d.value };
  if (!d.empty && d.ambiguous) return { ok: false, reason: `${ref.column}: data ambígua (${quote((cell as Cell).raw.trim())})` };
  return { ok: false, reason: cellProblem(ref.column, cell, ctx) };
}

const EPSILON = 1e-9;

function compareNumber(value: number, test: Extract<CellTest, { type: 'number' }>, label: string, ctx: RowContext): Tri {
  const a = resolveNumber(test.value, ctx);
  if (!a.ok) return unknown(a.reason);
  const shown = `${label}: ${formatNumber(value)}`;
  if (test.op === 'between') {
    const b = resolveNumber(test.value2, ctx);
    if (!b.ok) return unknown(b.reason);
    const [lo, hi] = a.value <= b.value ? [a.value, b.value] : [b.value, a.value];
    const ok = value >= lo - EPSILON && value <= hi + EPSILON;
    return { value: ok, reason: ok ? '' : `${shown} fora de ${formatNumber(lo)}–${formatNumber(hi)}` };
  }
  const x = a.value;
  const ok = {
    gt: value > x + EPSILON,
    gte: value >= x - EPSILON,
    lt: value < x - EPSILON,
    lte: value <= x + EPSILON,
    eq: Math.abs(value - x) <= EPSILON,
    ne: Math.abs(value - x) > EPSILON,
  }[test.op];
  return { value: ok, reason: ok ? '' : `${shown} ${NUMBER_NEGATED[test.op]} ${formatNumber(x)}` };
}

/** Applies a test to one cell. */
function evalTest(column: string, test: CellTest, ctx: RowContext): Tri {
  const cell = ctx.cell(column);
  if (!ctx.hasColumn(column)) return unknown(cellProblem(column, cell, ctx));
  switch (test.type) {
    case 'filled': {
      const filled = !isEmpty(cell);
      const ok = test.op === 'filled' ? filled : !filled;
      return { value: ok, reason: ok ? '' : `${column} ${filled ? 'preenchida' : 'vazia'}` };
    }
    case 'number': {
      const n = readNumber(cell);
      if (!n.ok) return unknown(cellProblem(column, cell, ctx));
      return compareNumber(n.value, test, column, ctx);
    }
    case 'option': {
      if (isEmpty(cell)) return unknown(`${column} vazia`);
      const raw = (cell as Cell).raw.trim();
      const k = textKey(raw);
      const keys = test.values.map(textKey);
      const hit = test.op === 'contains' ? keys.some((v) => v !== '' && k.includes(v)) : keys.includes(k);
      const ok = test.op === 'not_in' ? !hit : hit;
      if (ok) return { value: true, reason: '' };
      const why =
        test.op === 'in'
          ? `não é um de ${listText(test.values)}`
          : test.op === 'not_in'
            ? `é um de ${listText(test.values)}`
            : `não contém ${test.values.map(quote).join(' nem ')}`;
      return { value: false, reason: `${column}: ${quote(raw)} ${why}` };
    }
    case 'date': {
      const d = readDate(cell, ctx.dateOrder(column));
      if (!d.ok) {
        if (!d.empty && d.ambiguous) return unknown(`${column}: data ambígua (${quote((cell as Cell).raw.trim())})`);
        return unknown(cellProblem(column, cell, ctx));
      }
      const a = resolveDate(test.value, ctx);
      if (!a.ok) return unknown(a.reason);
      const shown = `${column}: ${formatIsoDate(d.value)}`;
      if (test.op === 'between') {
        const b = resolveDate(test.value2, ctx);
        if (!b.ok) return unknown(b.reason);
        const [lo, hi] = a.value <= b.value ? [a.value, b.value] : [b.value, a.value];
        const ok = d.value >= lo && d.value <= hi;
        return { value: ok, reason: ok ? '' : `${shown} fora de ${formatIsoDate(lo)}–${formatIsoDate(hi)}` };
      }
      const ok = test.op === 'before' ? d.value < a.value : test.op === 'after' ? d.value > a.value : d.value === a.value;
      const why = test.op === 'before' ? 'não é antes de' : test.op === 'after' ? 'não é depois de' : 'não é';
      return { value: ok, reason: ok ? '' : `${shown} ${why} ${formatIsoDate(a.value)}` };
    }
  }
}

function evalCondition(condition: Condition, ctx: RowContext): Tri {
  switch (condition.kind) {
    case 'column':
      return evalTest(condition.column, condition.test, ctx);
    case 'avg':
    case 'sum': {
      let total = 0;
      for (const column of condition.columns) {
        const cell = ctx.cell(column);
        const n = readNumber(cell);
        if (!n.ok) return unknown(cellProblem(column, cell, ctx));
        total += n.value;
      }
      const value = condition.kind === 'avg' ? total / condition.columns.length : total;
      const label = `${condition.kind === 'avg' ? 'média' : 'soma'} de ${columnsText(condition.columns)}`;
      return compareNumber(value, condition.test, label, ctx);
    }
    case 'atLeast': {
      const total = condition.columns.length;
      const needed =
        condition.unit === 'percent' ? Math.ceil((condition.amount / 100) * total - EPSILON) : Math.ceil(condition.amount);
      let yes = 0;
      let maybe = 0;
      let firstUnknown = '';
      for (const column of condition.columns) {
        const r = evalTest(column, condition.test, ctx);
        if (r.value === true) yes += 1;
        else if (r.value === null) {
          maybe += 1;
          firstUnknown ||= r.reason;
        }
      }
      const label = `${columnsText(condition.columns)} ${testText(condition.test, true)}: ${yes} de ${total} (precisa de ${needed})`;
      if (yes >= needed) return { value: true, reason: '' };
      if (yes + maybe < needed) return { value: false, reason: label };
      return unknown(`${label}; ${maybe} sem avaliar — ${firstUnknown}`);
    }
  }
}

export interface Evaluation {
  outcome: Outcome;
  /** Why it doesn't receive / needs review (empty when it receives). */
  reason: string;
}

export function evaluateRule(rule: SelectionRule | null, ctx: RowContext): Evaluation {
  if (!rule || rule.groups.length === 0) return { outcome: 'receive', reason: '' };
  const falses: string[] = [];
  const unknowns: string[] = [];
  for (const group of rule.groups) {
    let groupResult: Tri = { value: true, reason: '' };
    for (const condition of group.conditions) {
      const r = evalCondition(condition, ctx);
      if (r.value === false) {
        groupResult = r;
        break;
      }
      if (r.value === null && groupResult.value === true) groupResult = r;
    }
    if (groupResult.value === true) return { outcome: 'receive', reason: '' };
    (groupResult.value === false ? falses : unknowns).push(groupResult.reason);
  }
  if (unknowns.length > 0) return { outcome: 'review', reason: `não foi possível avaliar: ${unknowns.join(' · ')}` };
  return { outcome: 'reject', reason: falses.join(' · ') };
}

// ---------------------------------------------------------------------
// Columns used (saved rule signature, relinking)
// ---------------------------------------------------------------------

function refColumns(ref: ValueRef | undefined): string[] {
  return ref && ref.kind === 'column' ? [ref.column] : [];
}

function testColumns(test: CellTest): string[] {
  return test.type === 'number' || test.type === 'date' ? [...refColumns(test.value), ...refColumns(test.value2)] : [];
}

/** Every column the rule reads, without repeats, in order of appearance. */
export function ruleColumns(rule: SelectionRule | null): string[] {
  if (!rule) return [];
  const all: string[] = [];
  for (const group of rule.groups) {
    for (const c of group.conditions) {
      all.push(...(c.kind === 'column' ? [c.column] : c.columns), ...testColumns(c.test));
    }
  }
  return [...new Set(all)];
}

// ---------------------------------------------------------------------
// Validation of a rule sent by the client
// ---------------------------------------------------------------------

const MAX_GROUPS = 10;
const MAX_CONDITIONS = 20;
const MAX_COLUMNS = 200;
const MAX_VALUES = 100;

function bad(message: string): never {
  throw new UserError(`regra de seleção: ${message}`, 422, 'invalid_rule');
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function columnName(v: unknown): string {
  if (typeof v !== 'string' || v.trim() === '' || v.length > 300) bad('coluna inválida');
  return v;
}

function columnList(v: unknown): string[] {
  if (!Array.isArray(v) || v.length === 0) bad('escolha as colunas da condição');
  if (v.length > MAX_COLUMNS) bad(`no máximo ${MAX_COLUMNS} colunas por condição`);
  return [...new Set(v.map(columnName))];
}

function valueRef(v: unknown, type: 'number' | 'date'): ValueRef {
  if (!isObject(v)) bad('informe o valor da condição');
  if (v.kind === 'column') return { kind: 'column', column: columnName(v.column) };
  if (v.kind === 'edition') {
    if (type !== 'date') bad('a data da edição só serve para condições de data');
    if (v.which !== 'start' && v.which !== 'end') bad('escolha início ou fim da edição');
    return { kind: 'edition', which: v.which };
  }
  if (v.kind !== 'value') bad('valor da condição inválido');
  if (type === 'number') {
    const n = typeof v.value === 'number' ? v.value : typeof v.value === 'string' ? Number(v.value.replace(',', '.')) : NaN;
    if (!Number.isFinite(n)) bad('informe um número na condição');
    return { kind: 'value', value: n };
  }
  if (typeof v.value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.value)) bad('informe uma data (AAAA-MM-DD) na condição');
  return { kind: 'value', value: v.value };
}

function cellTest(v: unknown): CellTest {
  if (!isObject(v)) bad('condição sem teste');
  switch (v.type) {
    case 'number': {
      const ops: NumberOp[] = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'between'];
      if (!ops.includes(v.op as NumberOp)) bad('operador de número inválido');
      const op = v.op as NumberOp;
      return op === 'between'
        ? { type: 'number', op, value: valueRef(v.value, 'number'), value2: valueRef(v.value2, 'number') }
        : { type: 'number', op, value: valueRef(v.value, 'number') };
    }
    case 'option': {
      if (!['in', 'not_in', 'contains'].includes(v.op as string)) bad('operador de opção inválido');
      if (!Array.isArray(v.values) || v.values.length === 0) bad('escolha pelo menos um valor');
      if (v.values.length > MAX_VALUES) bad(`no máximo ${MAX_VALUES} valores`);
      const values = v.values.map((x) => {
        if (typeof x !== 'string' || x.length > 300) bad('valor inválido');
        return x;
      });
      if (v.op === 'contains' && values.every((x) => textKey(x) === '')) bad('informe o texto procurado');
      return { type: 'option', op: v.op as OptionOp, values };
    }
    case 'filled':
      if (v.op !== 'filled' && v.op !== 'empty') bad('operador inválido');
      return { type: 'filled', op: v.op };
    case 'date': {
      const ops: DateOp[] = ['before', 'after', 'between', 'on'];
      if (!ops.includes(v.op as DateOp)) bad('operador de data inválido');
      const op = v.op as DateOp;
      return op === 'between'
        ? { type: 'date', op, value: valueRef(v.value, 'date'), value2: valueRef(v.value2, 'date') }
        : { type: 'date', op, value: valueRef(v.value, 'date') };
    }
    default:
      bad('tipo de condição inválido');
  }
}

function condition(v: unknown): Condition {
  if (!isObject(v)) bad('condição inválida');
  const test = cellTest(v.test);
  switch (v.kind) {
    case 'column':
      return { kind: 'column', column: columnName(v.column), test };
    case 'avg':
    case 'sum':
      if (test.type !== 'number') bad('média e soma só aceitam comparação de número');
      return { kind: v.kind, columns: columnList(v.columns), test };
    case 'atLeast': {
      const unit = v.unit === 'percent' ? 'percent' : v.unit === 'count' ? 'count' : bad('use quantidade ou porcentagem');
      const amount = typeof v.amount === 'number' ? v.amount : Number(v.amount);
      const columns = columnList(v.columns);
      if (!Number.isFinite(amount) || amount <= 0) bad('"pelo menos" precisa de um número maior que zero');
      if (unit === 'percent' && amount > 100) bad('"pelo menos" em porcentagem vai até 100%');
      if (unit === 'count' && (!Number.isInteger(amount) || amount > columns.length)) {
        bad(`"pelo menos" precisa ser um número inteiro de 1 a ${columns.length}`);
      }
      return { kind: 'atLeast', columns, amount, unit, test };
    }
    default:
      bad('tipo de condição inválido');
  }
}

/** A rule from the request body; null = no rule (everyone receives). */
export function parseRule(value: unknown): SelectionRule | null {
  if (value === null) return null;
  if (!isObject(value) || !Array.isArray(value.groups)) bad('formato inválido');
  if (value.groups.length > MAX_GROUPS) bad(`no máximo ${MAX_GROUPS} grupos`);
  const groups: RuleGroup[] = [];
  for (const g of value.groups) {
    if (!isObject(g) || !Array.isArray(g.conditions)) bad('grupo inválido');
    if (g.conditions.length === 0) continue;
    if (g.conditions.length > MAX_CONDITIONS) bad(`no máximo ${MAX_CONDITIONS} condições por grupo`);
    groups.push({ conditions: g.conditions.map(condition) });
  }
  return groups.length === 0 ? null : { groups };
}

/** The rule with column references renamed (relinking a saved rule). */
export function renameRuleColumns(rule: SelectionRule, rename: (column: string) => string): SelectionRule {
  const ref = (r: ValueRef | undefined): ValueRef | undefined => (r && r.kind === 'column' ? { kind: 'column', column: rename(r.column) } : r);
  const test = <T extends CellTest>(t: T): T =>
    t.type === 'number' || t.type === 'date'
      ? ({ ...t, value: ref(t.value)!, ...(t.value2 ? { value2: ref(t.value2) } : {}) } as T)
      : t;
  return {
    groups: rule.groups.map((g) => ({
      conditions: g.conditions.map((c) =>
        c.kind === 'column'
          ? { ...c, column: rename(c.column), test: test(c.test) }
          : ({ ...c, columns: c.columns.map(rename), test: test(c.test) } as Condition)
      ),
    })),
  };
}
