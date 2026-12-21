// Selection rule evaluator and cell reading (pure, no database).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeRule, evaluateRule, parseRule, renameRuleColumns, ruleColumns, type Condition, type RowContext, type SelectionRule } from './rules';
import { detectColumnType, detectDateOrder, isEmpty, parseNumberText, readDate, readNumber, type Cell, type DateOrder } from './values';
import { buildTable, detectHeaderRow, parseCsv } from './sheet';
import { mapColumns, parseHoursText } from './fields';

/** A row context from a plain object of column → text (or Cell). */
function row(
  values: Record<string, string | Cell>,
  { edition = null, orders = {} }: { edition?: RowContext['edition']; orders?: Record<string, DateOrder> } = {}
): RowContext {
  const cells = new Map(Object.entries(values).map(([k, v]) => [k.toLowerCase(), typeof v === 'string' ? { raw: v } : v]));
  return {
    cell: (c) => cells.get(c.toLowerCase()),
    hasColumn: (c) => cells.has(c.toLowerCase()),
    dateOrder: (c) => orders[c] ?? null,
    edition,
  };
}

const rule = (...groups: Condition[][]): SelectionRule => ({ groups: groups.map((conditions) => ({ conditions })) });
const num = (column: string, op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'ne', value: number): Condition => ({
  kind: 'column',
  column,
  test: { type: 'number', op, value: { kind: 'value', value } },
});
const opt = (column: string, op: 'in' | 'not_in' | 'contains', ...values: string[]): Condition => ({
  kind: 'column',
  column,
  test: { type: 'option', op, values },
});

describe('valores', () => {
  it('números: vírgula, ponto, %, espaços, milhar', () => {
    assert.equal(parseNumberText('8,5'), 8.5);
    assert.equal(parseNumberText(' 8.5 '), 8.5);
    assert.equal(parseNumberText('75%'), 75);
    assert.equal(parseNumberText('1.234,5'), 1234.5);
    assert.equal(parseNumberText('1,234.5'), 1234.5);
    assert.equal(parseNumberText('1.234.567'), 1234567);
    assert.equal(parseNumberText('-3'), -3);
    assert.equal(parseNumberText('abc'), null);
    assert.equal(parseNumberText('7a'), null);
    // .xlsx percentage: 0.75 shown as 75%
    assert.deepEqual(readNumber({ raw: '75%', native: 0.75, percent: true }), { ok: true, value: 75 });
    assert.deepEqual(readNumber({ raw: '70%', native: 0.7, percent: true }), { ok: true, value: 70 });
  });

  it('vazio: em branco, espaços, -, N/A, #N/D', () => {
    for (const raw of ['', '   ', '-', 'N/A', 'n/a', '#N/D', '#N/A']) assert.equal(isEmpty({ raw }), true, raw);
    assert.equal(isEmpty({ raw: '0' }), false);
    assert.equal(isEmpty({ raw: '', native: 0 }), false);
  });

  it('datas: ISO, dd/mm, ambíguas, sem ano, ordem da coluna', () => {
    assert.deepEqual(readDate({ raw: '2026-12-21' }, null), { ok: true, value: '2026-12-21' });
    assert.deepEqual(readDate({ raw: '21/12/2026 14:30' }, null), { ok: true, value: '2026-12-21' });
    assert.deepEqual(readDate({ raw: '12/21/26 10:00:00' }, null), { ok: true, value: '2026-12-21' });
    assert.deepEqual(readDate({ raw: '05/11/2026' }, null), { ok: false, empty: false, ambiguous: true });
    assert.deepEqual(readDate({ raw: '05/11/2026' }, 'dmy'), { ok: true, value: '2026-11-05' });
    assert.deepEqual(readDate({ raw: '05/11/2026' }, 'mdy'), { ok: true, value: '2026-05-11' });
    assert.deepEqual(readDate({ raw: '05/05/2026' }, null), { ok: true, value: '2026-05-05' });
    assert.equal(readDate({ raw: '21/12' }, 'dmy').ok, false);
    assert.equal(readDate({ raw: '31/02/2026' }, 'dmy').ok, false);
    assert.deepEqual(readDate({ raw: '21/12/2026', native: new Date(Date.UTC(2026, 11, 21, 15)) }, null), {
      ok: true,
      value: '2026-12-21',
    });
    assert.equal(detectDateOrder([{ raw: '05/11/2026' }, { raw: '21/11/2026' }]), 'dmy');
    assert.equal(detectDateOrder([{ raw: '11/05/26' }, { raw: '11/21/26' }]), 'mdy');
    assert.equal(detectDateOrder([{ raw: '05/11/2026' }]), null);
  });

  it('tipo da coluna pelos valores', () => {
    assert.equal(detectColumnType([{ raw: '7,5' }, { raw: '10' }, { raw: '' }], null), 'number');
    assert.equal(detectColumnType([{ raw: '21/11/2026' }, { raw: '05/11/2026' }], 'dmy'), 'date');
    assert.equal(detectColumnType([{ raw: 'Aprovado' }, { raw: 'Reprovado' }, { raw: 'aprovado' }], null), 'option');
    assert.equal(detectColumnType([{ raw: 'Ana' }, { raw: 'Bruno' }, { raw: 'Carla' }], null), 'text');
    assert.equal(detectColumnType([{ raw: '' }, { raw: '-' }], null), 'empty');
  });

  it('carga horária: 8, 8h, 8 horas, 8,5, 08:30', () => {
    assert.equal(parseHoursText('8'), 8);
    assert.equal(parseHoursText('8h'), 8);
    assert.equal(parseHoursText('8 horas'), 8);
    assert.equal(parseHoursText('8,5 h'), 8.5);
    assert.equal(parseHoursText('08:30'), 8.5);
    assert.equal(parseHoursText('oito'), null);
  });
});

describe('planilha', () => {
  it('CSV com aspas, separador ; e quebra de linha dentro da célula', () => {
    const rows = parseCsv('Nome;Obs\r\n"Silva; Ana";"linha 1\nlinha 2"\r\nBruno;"diz ""oi"""\n');
    assert.deepEqual(rows, [
      ['Nome', 'Obs'],
      ['Silva; Ana', 'linha 1\nlinha 2'],
      ['Bruno', 'diz "oi"'],
    ]);
  });

  it('linha do cabeçalho detectada; linhas vazias ignoradas; nomes de coluna únicos', () => {
    const grid = {
      format: 'csv' as const,
      sheets: [],
      sheet: null,
      rows: parseCsv('Relatório da turma,,\n,,\nNome,Nota,Nota\nAna,7,8\n,,\nBruno,5,6\n').map((r) => r.map((raw) => ({ raw }))),
    };
    assert.equal(detectHeaderRow(grid.rows), 3);
    const table = buildTable(grid);
    assert.equal(table.headerRow, 3);
    assert.deepEqual(table.columns, ['Nome', 'Nota', 'Nota (2)']);
    assert.deepEqual(table.rows.map((r) => r.line), [4, 6]);
    assert.equal(table.emptyRows, 1);
    // chosen by the person
    assert.equal(buildTable(grid, 1).columns[0], 'Relatório da turma');
  });

  it('mapeamento de cabeçalhos por sinônimo, com troca manual', () => {
    const columns = ['Nome Completo', 'Endereço de e-mail', 'Município', 'UF', 'Formação', 'Nota'];
    const m = mapColumns(columns);
    assert.equal(m.name, 0);
    assert.equal(m.email, 1);
    assert.equal(m.city, 2);
    assert.equal(m.state, 3);
    assert.equal(m.educationLevel, 4);
    assert.equal(m.course, null);
    const changed = mapColumns(columns, { city: null, hours: 'nota' });
    assert.equal(changed.city, null);
    assert.equal(changed.hours, 5);
  });
});

describe('regra de seleção', () => {
  it('sem regra: todos recebem', () => {
    assert.deepEqual(evaluateRule(null, row({})), { outcome: 'receive', reason: '' });
    assert.match(describeRule(null), /Sem regra/);
  });

  it('número: comparações com motivo; vazio → revisar', () => {
    const r = rule([num('Nota Final', 'gt', 60)]);
    assert.equal(evaluateRule(r, row({ 'Nota Final': '61' })).outcome, 'receive');
    assert.deepEqual(evaluateRule(r, row({ 'Nota Final': '55' })), { outcome: 'reject', reason: 'Nota Final: 55 ≤ 60' });
    assert.equal(evaluateRule(r, row({ 'Nota Final': '60' })).outcome, 'reject');
    const empty = evaluateRule(r, row({ 'Nota Final': '' }));
    assert.equal(empty.outcome, 'review');
    assert.match(empty.reason, /Nota Final vazia/);
    assert.match(evaluateRule(r, row({ 'Nota Final': 'faltou' })).reason, /ilegível/);
    assert.equal(evaluateRule(rule([num('Nota', 'gte', 6)]), row({ Nota: '6,0' })).outcome, 'receive');
    assert.equal(evaluateRule(rule([num('Nota', 'ne', 0)]), row({ Nota: '0' })).outcome, 'reject');
    const between: Condition = {
      kind: 'column',
      column: 'Nota',
      test: { type: 'number', op: 'between', value: { kind: 'value', value: 10 }, value2: { kind: 'value', value: 6 } },
    };
    assert.equal(evaluateRule(rule([between]), row({ Nota: '8' })).outcome, 'receive');
    assert.equal(evaluateRule(rule([between]), row({ Nota: '10' })).outcome, 'receive');
    assert.equal(evaluateRule(rule([between]), row({ Nota: '5' })).reason, 'Nota: 5 fora de 6–10');
  });

  it('opção: é um de / não é um de / contém; sem acento e maiúscula; negativo com vazio → revisar', () => {
    const inRule = rule([opt('Status', 'in', 'Aprovado', 'Aprovado com ressalvas')]);
    assert.equal(evaluateRule(inRule, row({ Status: ' APROVADO ' })).outcome, 'receive');
    assert.equal(evaluateRule(inRule, row({ Status: 'aprovado com ressalvas' })).outcome, 'receive');
    assert.equal(evaluateRule(inRule, row({ Status: 'Aprovado (recuperação)' })).outcome, 'reject');
    const notIn = rule([opt('Status', 'not_in', 'Reprovado')]);
    assert.equal(evaluateRule(notIn, row({ Status: 'Aprovado' })).outcome, 'receive');
    assert.equal(evaluateRule(notIn, row({ Status: 'reprovado' })).outcome, 'reject');
    assert.equal(evaluateRule(notIn, row({ Status: '' })).outcome, 'review');
    // "contém" also catches "Não aprovado" — that's why it is a separate operator
    const contains = rule([opt('Status', 'contains', 'aprovado')]);
    assert.equal(evaluateRule(contains, row({ Status: 'Não aprovado' })).outcome, 'receive');
  });

  it('preenchida / vazia tratam o vazio (nunca revisar)', () => {
    const filled: Condition = { kind: 'column', column: 'Aprovado', test: { type: 'filled', op: 'filled' } };
    assert.equal(evaluateRule(rule([filled]), row({ Aprovado: 'X' })).outcome, 'receive');
    assert.deepEqual(evaluateRule(rule([filled]), row({ Aprovado: '-' })), { outcome: 'reject', reason: 'Aprovado vazia' });
  });

  it('data: antes/depois/no dia/entre; outra coluna; data da edição', () => {
    const before: Condition = {
      kind: 'column',
      column: 'Prova',
      test: { type: 'date', op: 'before', value: { kind: 'value', value: '2026-12-21' } },
    };
    assert.equal(evaluateRule(rule([before]), row({ Prova: '20/12/2026' })).outcome, 'receive');
    assert.equal(evaluateRule(rule([before]), row({ Prova: '2026-12-21 08:00' })).outcome, 'reject');
    assert.equal(evaluateRule(rule([before]), row({ Prova: '05/11/2026' })).outcome, 'review');
    assert.equal(evaluateRule(rule([before]), row({ Prova: '05/11/2026' }, { orders: { Prova: 'dmy' } })).outcome, 'receive');

    const deadline: Condition = {
      kind: 'column',
      column: 'Entrega',
      test: { type: 'date', op: 'before', value: { kind: 'column', column: 'Prazo' } },
    };
    assert.equal(evaluateRule(rule([deadline]), row({ Entrega: '2026-11-01', Prazo: '2026-11-02' })).outcome, 'receive');
    assert.equal(evaluateRule(rule([deadline]), row({ Entrega: '2026-11-03', Prazo: '2026-11-02' })).outcome, 'reject');

    const untilEnd: Condition = {
      kind: 'column',
      column: 'Concluiu em',
      test: { type: 'date', op: 'between', value: { kind: 'edition', which: 'start' }, value2: { kind: 'edition', which: 'end' } },
    };
    const edition = { startsOn: '2026-11-01', endsOn: '2026-11-30' };
    assert.equal(evaluateRule(rule([untilEnd]), row({ 'Concluiu em': '2026-11-30' }, { edition })).outcome, 'receive');
    assert.equal(evaluateRule(rule([untilEnd]), row({ 'Concluiu em': '2026-12-01' }, { edition })).outcome, 'reject');
    const noEdition = evaluateRule(rule([untilEnd]), row({ 'Concluiu em': '2026-11-30' }));
    assert.equal(noEdition.outcome, 'review');
    assert.match(noEdition.reason, /escolha a edição/);
  });

  it('valor = outra coluna (Nota ≥ Nota mínima)', () => {
    const c: Condition = { kind: 'column', column: 'Nota', test: { type: 'number', op: 'gte', value: { kind: 'column', column: 'Nota mínima' } } };
    assert.equal(evaluateRule(rule([c]), row({ Nota: '7', 'Nota mínima': '6' })).outcome, 'receive');
    assert.equal(evaluateRule(rule([c]), row({ Nota: '5', 'Nota mínima': '6' })).outcome, 'reject');
    assert.equal(evaluateRule(rule([c]), row({ Nota: '7', 'Nota mínima': '' })).outcome, 'review');
  });

  it('média e soma de colunas', () => {
    const avg: Condition = {
      kind: 'avg',
      columns: ['P1', 'P2', 'Trabalho'],
      test: { type: 'number', op: 'gte', value: { kind: 'value', value: 6 } },
    };
    assert.equal(evaluateRule(rule([avg]), row({ P1: '5', P2: '7', Trabalho: '6' })).outcome, 'receive');
    const low = evaluateRule(rule([avg]), row({ P1: '5', P2: '5', Trabalho: '6,5' }));
    assert.equal(low.outcome, 'reject');
    assert.equal(low.reason, 'média de P1, P2, Trabalho: 5,5 < 6');
    assert.equal(evaluateRule(rule([avg]), row({ P1: '5', P2: '', Trabalho: '6' })).outcome, 'review');
    const sum: Condition = { ...avg, kind: 'sum', test: { type: 'number', op: 'gte', value: { kind: 'value', value: 18 } } };
    assert.equal(evaluateRule(rule([sum]), row({ P1: '5', P2: '7', Trabalho: '6' })).outcome, 'receive');
  });

  it('pelo menos N% das colunas; vazias contam como incerteza', () => {
    const aulas = Array.from({ length: 12 }, (_, i) => `Aula ${i + 1}`);
    const atLeast: Condition = { kind: 'atLeast', columns: aulas, amount: 75, unit: 'percent', test: { type: 'option', op: 'in', values: ['X'] } };
    const presences = (marks: string[]) => row(Object.fromEntries(aulas.map((a, i) => [a, marks[i] ?? ''])));
    const nine = [...Array(9).fill('X'), 'F', 'F', 'F'];
    assert.equal(evaluateRule(rule([atLeast]), presences(nine)).outcome, 'receive');
    const eight = [...Array(8).fill('X'), 'F', 'F', 'F', 'F'];
    const r8 = evaluateRule(rule([atLeast]), presences(eight));
    assert.equal(r8.outcome, 'reject');
    assert.match(r8.reason, /8 de 12 \(precisa de 9\)/);
    // 8 X + 4 empty: could still reach 9 → review
    assert.equal(evaluateRule(rule([atLeast]), presences(Array(8).fill('X'))).outcome, 'review');
    // "preenchidas" handles empty cells
    const filled: Condition = { ...atLeast, test: { type: 'filled', op: 'filled' } };
    assert.equal(evaluateRule(rule([filled]), presences(Array(8).fill('X'))).outcome, 'reject');
    // the rule keeps working with another number of classes
    const ten = Array.from({ length: 10 }, (_, i) => `Aula ${i + 1}`);
    const r10: Condition = { ...atLeast, columns: ten };
    assert.equal(evaluateRule(rule([r10]), presences([...Array(8).fill('X'), 'F', 'F'])).outcome, 'receive');
    // count
    const count: Condition = { ...atLeast, amount: 10, unit: 'count' };
    assert.equal(evaluateRule(rule([count]), presences(nine)).outcome, 'reject');
  });

  it('grupos E ligados por OU, lógica de três valores', () => {
    const r = rule([num('Nota Final', 'gt', 60), num('Presença', 'gte', 75)], [opt('Status', 'in', 'Aprovado pelo conselho')]);
    assert.equal(evaluateRule(r, row({ 'Nota Final': '70', Presença: '80', Status: '' })).outcome, 'receive');
    assert.equal(evaluateRule(r, row({ 'Nota Final': '50', Presença: '80', Status: 'Aprovado pelo conselho' })).outcome, 'receive');
    const rejected = evaluateRule(r, row({ 'Nota Final': '50', Presença: '80', Status: 'Reprovado' }));
    assert.equal(rejected.outcome, 'reject');
    assert.match(rejected.reason, /Nota Final: 50 ≤ 60 · Status/);
    // group 1 false (nota) even with presence empty; group 2 unknown (status empty) → review
    assert.equal(evaluateRule(r, row({ 'Nota Final': '50', Presença: '', Status: '' })).outcome, 'review');
    // a false condition decides the group even when another one is unknown
    const one = rule([num('Nota Final', 'gt', 60), num('Presença', 'gte', 75)]);
    assert.equal(evaluateRule(one, row({ 'Nota Final': '', Presença: '50' })).outcome, 'reject');
    assert.equal(evaluateRule(one, row({ 'Nota Final': '', Presença: '80' })).outcome, 'review');
  });

  it('coluna ausente → revisar; frase da regra; colunas usadas; religar', () => {
    const r = rule([num('Nota Final', 'gt', 60), num('Presença', 'gte', 75)], [opt('Status', 'in', 'Aprovado pelo conselho')]);
    const missing = evaluateRule(rule([num('Nota', 'gt', 6)]), row({ Outra: '1' }));
    assert.equal(missing.outcome, 'review');
    assert.match(missing.reason, /não está na planilha/);
    assert.equal(
      describeRule(r),
      'Recebe quem atende a: (Nota Final > 60 e Presença ≥ 75) ou (Status é um de "Aprovado pelo conselho").'
    );
    assert.deepEqual(ruleColumns(r), ['Nota Final', 'Presença', 'Status']);
    const relinked = renameRuleColumns(r, (c) => (c === 'Presença' ? 'Frequência' : c));
    assert.deepEqual(ruleColumns(relinked), ['Nota Final', 'Frequência', 'Status']);
  });

  it('validação da regra vinda do cliente', () => {
    assert.equal(parseRule(null), null);
    assert.equal(parseRule({ groups: [{ conditions: [] }] }), null);
    const ok = parseRule({
      groups: [{ conditions: [{ kind: 'column', column: 'Nota', test: { type: 'number', op: 'gt', value: { kind: 'value', value: '6,5' } } }] }],
    });
    assert.deepEqual(ok!.groups[0].conditions[0], {
      kind: 'column',
      column: 'Nota',
      test: { type: 'number', op: 'gt', value: { kind: 'value', value: 6.5 } },
    });
    const invalid = (value: unknown) => assert.throws(() => parseRule(value), /regra de seleção/);
    invalid({});
    invalid({ groups: [{ conditions: [{ kind: 'column', column: 'Nota', test: { type: 'number', op: 'xx', value: { kind: 'value', value: 1 } } }] }] });
    invalid({ groups: [{ conditions: [{ kind: 'avg', columns: ['A'], test: { type: 'option', op: 'in', values: ['x'] } }] }] });
    invalid({ groups: [{ conditions: [{ kind: 'atLeast', columns: ['A', 'B'], amount: 3, unit: 'count', test: { type: 'filled', op: 'filled' } }] }] });
    invalid({ groups: [{ conditions: [{ kind: 'column', column: 'Nota', test: { type: 'number', op: 'gt', value: { kind: 'edition', which: 'end' } } }] }] });
    invalid({ groups: [{ conditions: [{ kind: 'column', column: 'S', test: { type: 'option', op: 'in', values: [] } }] }] });
  });
});
