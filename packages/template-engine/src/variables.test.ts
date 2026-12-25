import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { documentSchema, type TemplateDocument } from './schema';
import { checkVariables, courseDatesText, formatValue, longPeriod, requiredColumns, resolveVariables, usedVariables } from './variables';

/** A document whose single text uses `placed` variables, with `variables` defined. */
function doc(placed: string[], variables: unknown[] = [], extra: Record<string, unknown> = {}): TemplateDocument {
  return documentSchema.parse({
    schemaVersion: 1,
    variables,
    ...extra,
    pages: [
      {
        id: 'p1',
        elements: [
          {
            id: 't1',
            type: 'text',
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            style: { fontFamily: 'Mono', fontSize: 10 },
            paragraphs: [{ runs: placed.map((variable) => ({ variable })) }],
          },
        ],
      },
    ],
  });
}

describe('origens das variáveis', () => {
  it('sistema, coluna (cabeçalho sem acento/caixa/espaço), fixo e composição', () => {
    const d = doc(['nome', 'cpf', 'local_data'], [
      { name: 'cpf', source: { kind: 'column', column: 'CPF do Aluno' } },
      { name: 'cidade', source: { kind: 'fixed', value: 'Cataguases' } },
      { name: 'local_data', source: { kind: 'composition', template: '{cidade}, {data_conclusao}' } },
    ]);
    const { values, problems } = resolveVariables(d, {
      system: { nome: 'Ana Lima', data_conclusao: '7 de agosto de 2026' },
      row: { ' cpf do  ALUNO ': '123.456.789-00' },
    });
    assert.deepEqual(problems, []);
    assert.deepEqual(values, {
      nome: 'Ana Lima',
      cpf: '123.456.789-00',
      local_data: 'Cataguases, 7 de agosto de 2026',
      cidade: 'Cataguases',
      data_conclusao: '7 de agosto de 2026',
    });
  });

  it('só as usadas são resolvidas e podem dar problema', () => {
    const d = doc(['nome'], [{ name: 'instrutor', source: { kind: 'column', column: 'Instrutor' } }]);
    const { values, problems } = resolveVariables(d, { system: { nome: 'Ana' }, row: {} });
    assert.deepEqual(values, { nome: 'Ana' });
    assert.deepEqual(problems, []);
  });

  it('coluna ausente, valor vazio e valor padrão', () => {
    const d = doc(['a', 'b', 'c'], [
      { name: 'a', source: { kind: 'column', column: 'Coluna A' } },
      { name: 'b', source: { kind: 'column', column: 'Coluna B' } },
      { name: 'c', source: { kind: 'column', column: 'Coluna C' }, ifEmpty: { kind: 'default', value: '—' } },
    ]);
    const { values, problems } = resolveVariables(d, { system: {}, row: { 'Coluna B': '  ' } });
    assert.deepEqual(values, { c: '—' });
    assert.deepEqual(
      problems.map((p) => [p.variable, p.code]),
      [
        ['a', 'missing_column'],
        ['b', 'empty'],
      ]
    );
    assert.match(problems[0].message, /não tem a coluna "Coluna A"/);
  });

  it('variável do sistema vazia: padrão do template ou problema', () => {
    const d = doc(['edicao_cidade', 'aluno_uf'], [], { systemDefaults: { edicao_cidade: 'Cataguases' } });
    const { values, problems } = resolveVariables(d, { system: { edicao_cidade: null, aluno_uf: '' } });
    assert.deepEqual(values, { edicao_cidade: 'Cataguases' });
    assert.deepEqual(problems.map((p) => p.variable), ['aluno_uf']);
  });

  it('composição com uma parte vazia usa o padrão dela, ou vira problema', () => {
    const vars = (ifEmpty: unknown) => [
      { name: 'x', source: { kind: 'column', column: 'X' } },
      { name: 'frase', source: { kind: 'composition', template: 'Olá {x}' }, ifEmpty },
    ];
    const withDefault = resolveVariables(doc(['frase'], vars({ kind: 'default', value: 'Olá' })), { system: {}, row: {} });
    assert.equal(withDefault.values.frase, 'Olá');
    assert.deepEqual(withDefault.problems, []);
    const strict = resolveVariables(doc(['frase'], vars({ kind: 'problem' })), { system: {}, row: {} });
    assert.equal(strict.problems[0].variable, 'frase');
    assert.match(strict.problems[0].message, /depende de \{x\}/);
  });
});

describe('formatos', () => {
  it('texto, maiúsculas, minúsculas e nome próprio', () => {
    assert.equal(formatValue('Ação', 'upper'), 'AÇÃO');
    assert.equal(formatValue('AÇÃO', 'lower'), 'ação');
    assert.equal(formatValue('  CLÁUDIA  cristina DA silva ', 'name'), 'Cláudia Cristina da Silva');
    assert.equal(formatValue(' como veio ', 'raw'), ' como veio ');
  });

  it('datas por extenso e curta; o que não é data fica como veio', () => {
    assert.equal(formatValue('2026-08-07', 'date_long'), '7 de agosto de 2026');
    assert.equal(formatValue('07/08/2026', 'date_long'), '7 de agosto de 2026');
    assert.equal(formatValue('2026-08-07', 'date_short'), '07/08/2026');
    assert.equal(formatValue('31/02/2026', 'date_short'), '31/02/2026');
    assert.equal(formatValue('ontem', 'date_long'), 'ontem');
  });

  it('número no formato brasileiro', () => {
    assert.equal(formatValue('8.5', 'number'), '8,5');
    assert.equal(formatValue('8,5', 'number'), '8,5');
    assert.equal(formatValue('1.234,5', 'number'), '1.234,5');
    assert.equal(formatValue('1234', 'number'), '1.234');
    assert.equal(formatValue('oito', 'number'), 'oito');
  });

  it('período da edição', () => {
    assert.equal(longPeriod([2026, 11, 1], [2026, 11, 30]), '1 a 30 de novembro de 2026');
    assert.equal(longPeriod([2026, 10, 28], [2026, 11, 3]), '28 de outubro a 3 de novembro de 2026');
    assert.equal(longPeriod([2026, 12, 28], [2027, 1, 3]), '28 de dezembro de 2026 a 3 de janeiro de 2027');
    assert.equal(longPeriod([2026, 11, 5], [2026, 11, 5]), '5 de novembro de 2026');
  });

  it('data/duração por dias', () => {
    const days = (...d: [number, number, number][]) => courseDatesText({ mode: 'days', days: d });
    assert.equal(days([2026, 1, 17]), 'dia 17 de janeiro de 2026');
    assert.equal(days([2026, 12, 18], [2026, 12, 4], [2026, 12, 11]), 'dias 04, 11 e 18 de dezembro de 2026');
    assert.equal(days([2026, 11, 28], [2026, 12, 2]), 'dias 28 de novembro e 02 de dezembro de 2026');
    assert.equal(days([2026, 11, 25], [2026, 11, 28], [2026, 12, 2], [2026, 12, 5]), 'dias 25 e 28 de novembro e 02 e 05 de dezembro de 2026');
    assert.equal(days([2026, 12, 30], [2027, 1, 2]), 'dias 30 de dezembro de 2026 e 02 de janeiro de 2027');
    assert.equal(days([2026, 3, 4], [2026, 3, 4]), 'dia 04 de março de 2026');
    assert.equal(days(), null);
    assert.equal(
      courseDatesText({ mode: 'days', days: [[2026, 12, 4], [2026, 12, 11], [2026, 12, 18]] }, 'numeric'),
      'dias 04/12/2026, 11/12/2026 e 18/12/2026'
    );
    assert.equal(courseDatesText({ mode: 'days', days: [[2026, 1, 17]] }, 'numeric'), 'dia 17/01/2026');
  });

  it('data/duração por intervalo', () => {
    const interval = (start: [number, number, number], end: [number, number, number], format?: 'long' | 'numeric') =>
      courseDatesText({ mode: 'interval', start, end }, format);
    assert.equal(interval([2026, 3, 21], [2026, 3, 25]), 'entre os dias 21 e 25 de março de 2026');
    assert.equal(interval([2026, 11, 28], [2026, 12, 2]), 'entre os dias 28 de novembro e 02 de dezembro de 2026');
    assert.equal(interval([2026, 12, 30], [2027, 1, 2]), 'entre os dias 30 de dezembro de 2026 e 02 de janeiro de 2027');
    assert.equal(interval([2026, 3, 25], [2026, 3, 21]), 'entre os dias 21 e 25 de março de 2026');
    assert.equal(interval([2026, 1, 17], [2026, 1, 17]), 'dia 17 de janeiro de 2026');
    assert.equal(interval([2026, 3, 21], [2026, 3, 25], 'numeric'), 'entre os dias 21/03/2026 e 25/03/2026');
  });
});

describe('verificações para publicar', () => {
  it('ciclo, variável inexistente e nome do sistema reutilizado', () => {
    const d = doc(['a', 'fantasma'], [
      { name: 'a', source: { kind: 'composition', template: '{b}' } },
      { name: 'b', source: { kind: 'composition', template: 'x {c}' } },
      { name: 'c', source: { kind: 'composition', template: '{a} {sumida}' } },
      { name: 'curso', source: { kind: 'fixed', value: 'Outro' } },
    ]);
    const issues = checkVariables(d);
    assert.deepEqual(
      issues.map((i) => i.code).sort(),
      ['cycle', 'reserved', 'unknown', 'unknown'].sort()
    );
    assert.match(issues.find((i) => i.code === 'cycle')!.message, /\{a\} → \{b\} → \{c\} → \{a\}/);
    // resolving a cycle does not hang
    const { problems } = resolveVariables(d, { system: {} });
    assert.ok(problems.some((p) => p.code === 'cycle'));
  });

  it('colunas exigidas, inclusive pelas composições', () => {
    const d = doc(['frase'], [
      { name: 'cpf', source: { kind: 'column', column: 'CPF' } },
      { name: 'turno', source: { kind: 'column', column: 'Turno' }, ifEmpty: { kind: 'default', value: 'integral' } },
      { name: 'nao_usada', source: { kind: 'column', column: 'Outra' } },
      { name: 'frase', source: { kind: 'composition', template: '{cpf} {turno} {nome}' } },
    ]);
    assert.deepEqual([...usedVariables(d)].sort(), ['cpf', 'frase', 'nome', 'turno']);
    assert.deepEqual(requiredColumns(d), [
      { variable: 'cpf', column: 'CPF', optional: false },
      { variable: 'turno', column: 'Turno', optional: true },
    ]);
  });
});
