// Document layout: schema validation, tables, shapes, images, groups and
// rotation, plus "photograph" (snapshot) tests of whole draw lists.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DrawOp, TextOp } from './drawList';
import { apply, boundingBox } from './geometry';
import { fitTextBoxes, layoutDocument } from './layout';
import { documentSchema, parseDocument, type TemplateDocumentInput } from './schema';
import { layoutTable } from './table';
import { matchSnapshot, monoProvider } from './testing';

const fonts = monoProvider();
const style = { fontFamily: 'Mono', fontSize: 10, color: '#222222' };

function page(elements: unknown[], background: unknown = null): TemplateDocumentInput {
  return { schemaVersion: 1, pages: [{ id: 'p1', background, elements }] } as TemplateDocumentInput;
}

const run = (input: TemplateDocumentInput, values: Record<string, string> = {}, assets = {}) =>
  layoutDocument(documentSchema.parse(input), { fonts, values, assets });

const textBox = (id: string, text: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'text',
  x: 0,
  y: 0,
  width: 200,
  height: 50,
  style,
  paragraphs: [{ runs: [{ text }] }],
  ...extra,
});

describe('esquema do documento', () => {
  it('preenche os padrões', () => {
    const doc = documentSchema.parse(page([textBox('t', 'oi', { overflow: { mode: 'shrink', minFontSize: 6 } })]));
    assert.equal(doc.pageSize, 'A4_LANDSCAPE');
    const el = doc.pages[0].elements[0];
    // a text saved before the option reads as a fixed box, wrapping by word
    assert.deepEqual(el.type === 'text' && [el.box, el.wrap], ['fixed', 'word']);
    assert.ok(!('overflow' in el), 'o antigo "se o texto não couber" some ao ler');
    assert.equal(el.rotation, 0);
    assert.equal(el.opacity, 1);
  });

  it('recusa cor inválida, ids repetidos e células sobrepostas', () => {
    const bad = parseDocument(
      page([
        textBox('t', 'oi', { style: { ...style, color: 'vermelho' } }),
        textBox('t', 'de novo'),
        { id: 'tb', type: 'table', x: 0, y: 0, width: 100, height: 40, columns: [50, 50], rows: [20, 20], style,
          cells: [{ row: 0, col: 0, colSpan: 2 }, { row: 0, col: 1 }] },
      ])
    );
    assert.equal(bad.ok, false);
    const messages = bad.ok ? [] : bad.problems.map((p) => p.message);
    assert.ok(messages.some((m) => /#RRGGBB/.test(m)));
    assert.ok(messages.some((m) => /id repetido/.test(m)));
    assert.ok(messages.some((m) => /sobrepostas/.test(m)));
  });

  it('limite de páginas', () => {
    const pages = Array.from({ length: 11 }, (_, i) => ({ id: `p${i}`, elements: [] }));
    assert.equal(parseDocument({ schemaVersion: 1, pages }).ok, false);
  });
});

describe('tabela', () => {
  const table = (cells: unknown[], extra: Record<string, unknown> = {}) =>
    documentSchema.parse(
      page([{ id: 'tb', type: 'table', x: 0, y: 0, width: 100, height: 40, columns: [40, 60], rows: [20, 20], padding: 2, style, cells, ...extra }])
    ).pages[0].elements[0];

  it('linha cresce com o conteúdo; mesclagem ocupa as colunas', () => {
    const el = table([
      { row: 0, col: 0, colSpan: 2, content: { style, paragraphs: [{ runs: [{ text: 'titulo' }] }] } },
      // 36 pt of room: "aaaa bbbb" breaks in two lines → 24 + 4 = 28
      { row: 1, col: 0, content: { style, paragraphs: [{ runs: [{ text: 'aaaa bbbb' }] }] } },
    ]);
    if (el.type !== 'table') throw new Error('tabela');
    const laid = layoutTable(el, { fonts, values: {} });
    assert.deepEqual(laid.rowHeights, [20, 28]);
    assert.equal(laid.height, 48);
    const texts = laid.ops.filter((op): op is TextOp => op.kind === 'text').map((op) => [op.text, op.x, op.y]);
    assert.deepEqual(texts, [
      ['titulo', 2, 11],
      ['aaaa', 2, 31],
      ['bbbb', 2, 43],
    ]);
  });

  it('célula mesclada em linhas cresce a última linha', () => {
    const el = table([
      { row: 0, col: 0, rowSpan: 2, content: { style, paragraphs: [{ runs: [{ text: 'a\nb\nc\nd' }] }] } },
    ]);
    if (el.type !== 'table') throw new Error('tabela');
    // 4 lines × 12 + 4 = 52 > 20 + 20 → second row = 32
    assert.deepEqual(layoutTable(el, { fonts, values: {} }).rowHeights, [20, 32]);
  });

  it('bordas: padrão da tabela, própria da célula, nenhuma; arestas comuns uma vez só', () => {
    const border = { color: '#000000', width: 1 };
    const lines = (cells: unknown[]) => {
      const el = table(cells, { border, rows: [20] });
      if (el.type !== 'table') throw new Error('tabela');
      return layoutTable(el, { fonts, values: {} }).ops.filter((op) => op.kind === 'line').length;
    };
    // two cells × 4 sides, the shared edge drawn once
    assert.equal(lines([]), 7);
    // no border on the shared edge from either side
    assert.equal(lines([{ row: 0, col: 0, borders: { right: null } }, { row: 0, col: 1, borders: { left: null } }]), 6);
    // the cell's own border replaces the default
    const thick = { color: '#ff0000', width: 3 };
    assert.equal(lines([{ row: 0, col: 0, borders: { top: thick } }]), 7);
  });
});

describe('formas, imagens, grupos e rotação', () => {
  it('polígono regular inscrito na caixa', () => {
    const { pages } = run(page([{ id: 'tri', type: 'polygon', x: 10, y: 10, width: 100, height: 100, sides: 3, fill: { color: '#ff0000' } }]));
    const op = pages[0].ops[0];
    assert.equal(op.kind, 'polygon');
    if (op.kind === 'polygon') assert.deepEqual(op.points[0], [50, 0]);
  });

  it('forma sem preenchimento nem borda não desenha nada', () => {
    assert.equal(run(page([{ id: 'e', type: 'ellipse', x: 0, y: 0, width: 10, height: 10 }])).pages[0].ops.length, 0);
  });

  it('imagem: preencher recorta, caber centraliza, esticar ocupa a caixa', () => {
    const img = (fit: string) => ({ id: 'i', type: 'image', x: 0, y: 0, width: 100, height: 100, assetId: 'a1', fit });
    const assets = { a1: { width: 200, height: 100 } };
    const pick = (fit: string) => {
      const op = run(page([img(fit)]), {}, assets).pages[0].ops[0];
      return op.kind === 'image' ? [op.x, op.y, op.width, op.height, op.clip !== null] : null;
    };
    assert.deepEqual(pick('cover'), [-50, 0, 200, 100, true]);
    assert.deepEqual(pick('contain'), [0, 25, 100, 50, false]);
    assert.deepEqual(pick('stretch'), [0, 0, 100, 100, false]);
  });

  it('imagem espelhada: a matriz inverte em torno do centro da caixa', () => {
    const img = { id: 'i', type: 'image', x: 10, y: 20, width: 100, height: 50, assetId: 'a1', fit: 'stretch' };
    const assets = { a1: { width: 100, height: 50 } };
    const matrixOf = (extra: Record<string, unknown>) => run(page([{ ...img, ...extra }]), {}, assets).pages[0].ops[0].matrix;
    assert.deepEqual(matrixOf({}), [1, 0, 0, 1, 10, 20]);
    assert.deepEqual(matrixOf({ flipX: true }), [-1, 0, 0, 1, 110, 20]);
    assert.deepEqual(matrixOf({ flipY: true }), [1, 0, 0, -1, 10, 70]);
  });

  it('imagem ou fundo ausente vira aviso', () => {
    const { pages, warnings } = run(
      page([{ id: 'i', type: 'image', x: 0, y: 0, width: 10, height: 10, assetId: 'nada' }], { assetId: 'sumiu' })
    );
    assert.equal(pages[0].ops.length, 0);
    assert.deepEqual(warnings.map((w) => w.code), ['missing_asset', 'missing_asset']);
  });

  it('grupo girado: a matriz acumula e a opacidade multiplica', () => {
    const { pages } = run(
      page([
        {
          id: 'g',
          type: 'group',
          x: 100,
          y: 100,
          width: 100,
          height: 50,
          rotation: 90,
          opacity: 0.5,
          children: [{ id: 'r', type: 'line', x: 0, y: 0, width: 100, height: 0, opacity: 0.5, from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, stroke: { color: '#000000', width: 1 } }],
        },
      ])
    );
    const op = pages[0].ops[0];
    assert.equal(op.opacity, 0.25);
    // the group's top-left corner, rotated 90° clockwise around (150, 125)
    assert.deepEqual(apply(op.matrix, 0, 0), [175, 75]);
    assert.deepEqual(apply(op.matrix, 100, 0), [175, 175]);
  });

  it('caixa envolvente de um elemento girado', () => {
    const { pages } = run(page([{ id: 'e', type: 'ellipse', x: 0, y: 0, width: 100, height: 50, rotation: 90, fill: { color: '#000000' } }]));
    assert.deepEqual(boundingBox(pages[0].ops[0].matrix, { x: 0, y: 0, width: 100, height: 50 }), { x: 25, y: -25, width: 50, height: 100 });
  });

  it('elemento oculto não aparece', () => {
    assert.equal(run(page([textBox('t', 'x', { hidden: true })])).pages[0].ops.length, 0);
  });
});

describe('caixa de texto variável', () => {
  // Mono 10 pt: "abcdef" = 30 pt wide, one 12 pt line
  const auto = (extra: Record<string, unknown>) =>
    documentSchema.parse(page([textBox('t', 'abcdef', { box: 'auto', x: 100, y: 100, width: 50, height: 20, ...extra })]));
  const frame = (doc: ReturnType<typeof auto>) => {
    const el = doc.pages[0].elements[0];
    return [el.x, el.y, el.width, el.height];
  };

  it('ajusta ao texto mantendo a âncora (esquerda/topo; centro/meio)', () => {
    assert.deepEqual(frame(fitTextBoxes(auto({}), { fonts, values: {} })), [100, 100, 30, 12]);
    const centered = auto({ verticalAlign: 'middle', paragraphs: [{ runs: [{ text: 'abcdef' }], align: 'center' }] });
    assert.deepEqual(frame(fitTextBoxes(centered, { fonts, values: {} })), [110, 104, 30, 12]);
  });

  it('girada, o canto ancorado fica no mesmo lugar da página', () => {
    const doc = auto({ rotation: 90 });
    const before = layoutDocument(doc, { fonts, values: {}, assets: {} }).pages[0].ops[0] as TextOp;
    const fitted = fitTextBoxes(doc, { fonts, values: {} });
    const after = layoutDocument(fitted, { fonts, values: {}, assets: {} }).pages[0].ops[0] as TextOp;
    const at = (op: TextOp) => apply(op.matrix, op.x, op.y).map((n) => Math.round(n * 1000) / 1000);
    assert.deepEqual(at(after), at(before));
  });

  it('sem mudança devolve o mesmo documento; caixa fixa não muda', () => {
    const fitted = fitTextBoxes(auto({}), { fonts, values: {} });
    assert.equal(fitTextBoxes(fitted, { fonts, values: {} }), fitted);
    const fixed = documentSchema.parse(page([textBox('t', 'abcdef', { width: 50, height: 20 })]));
    assert.equal(fitTextBoxes(fixed, { fonts, values: {} }), fixed);
  });

  it('no PDF, o texto mais longo cresce a partir da âncora e não avisa', () => {
    const doc = documentSchema.parse(page([textBox('t', '', { box: 'auto', x: 100, y: 100, width: 50, height: 12, paragraphs: [{ runs: [{ variable: 'nome' }], align: 'right' }] })]));
    const { pages, warnings } = run(doc, { nome: 'abcdefghijklmnopqrst' });
    assert.deepEqual(warnings, []);
    const op = pages[0].ops[0] as TextOp;
    assert.deepEqual([op.text, apply(op.matrix, op.x, 0)[0]], ['abcdefghijklmnopqrst', 150 - 100]);
  });
});

describe('fotografias da lista de desenho', () => {
  const certificate = page(
    [
      textBox('titulo', 'CERTIFICADO', { x: 100, y: 60, width: 642, height: 40, style: { ...style, fontSize: 30, bold: true }, paragraphs: [{ runs: [{ text: 'CERTIFICADO' }], align: 'center' }] }),
      {
        id: 'corpo',
        type: 'text',
        x: 120,
        y: 200,
        width: 600,
        height: 50,
        style: { ...style, fontSize: 14 },
        paragraphs: [
          {
            align: 'justify',
            lineHeight: 1.5,
            runs: [
              { text: 'Certificamos que ' },
              { variable: 'nome', style: { bold: true, underline: true } },
              { text: ' concluiu o curso ' },
              { variable: 'curso', style: { bold: true } },
              { text: ' com carga horária de ' },
              { variable: 'carga_horaria' },
              { text: ' horas.' },
            ],
          },
        ],
      },
      { id: 'linha', type: 'line', x: 321, y: 450, width: 200, height: 0, from: { x: 0, y: 0 }, to: { x: 200, y: 0 }, stroke: { color: '#333333', width: 0.75, style: 'dashed' } },
      { id: 'selo', type: 'polygon', x: 700, y: 420, width: 80, height: 80, rotation: 15, sides: 6, fill: { color: '#c9a227', opacity: 0.8 }, stroke: { color: '#7a5c00', width: 2 } },
      {
        id: 'grade',
        type: 'table',
        x: 120,
        y: 300,
        width: 300,
        height: 60,
        columns: [100, 200],
        rows: [20, 20],
        border: { color: '#999999', width: 0.5 },
        style: { ...style, fontSize: 9 },
        cells: [
          { row: 0, col: 0, colSpan: 2, fill: { color: '#eeeeee' }, content: { style: { ...style, fontSize: 9, bold: true }, paragraphs: [{ runs: [{ text: 'Módulos' }], align: 'center' }] } },
          { row: 1, col: 0, content: { style: { ...style, fontSize: 9 }, paragraphs: [{ runs: [{ text: 'Módulo 1' }] }] } },
          { row: 1, col: 1, content: { style: { ...style, fontSize: 9 }, paragraphs: [{ runs: [{ text: 'Introdução à inteligência artificial generativa' }] }] } },
        ],
      },
    ],
    { assetId: 'fundo', fit: 'cover' }
  );
  const assets = { fundo: { width: 3508, height: 2480 } };

  it('certificado com nome curto', () => {
    const { pages, warnings } = run(certificate, { nome: 'Ana Lima', curso: 'Excel', carga_horaria: '8' }, assets);
    assert.deepEqual(warnings, []);
    matchSnapshot('certificado-nome-curto', pages);
  });

  it('certificado com variáveis longas (caixa fixa: quebra, avisa e não reduz a fonte)', () => {
    const { pages, warnings } = run(
      certificate,
      {
        nome: 'Maria Aparecida dos Santos Cavalcante de Albuquerque Figueiredo',
        curso: 'Formação Continuada em Inteligência Artificial Generativa Aplicada à Educação Básica',
        carga_horaria: '120',
      },
      assets
    );
    assert.deepEqual(
      warnings.map((w) => [w.elementId, w.code]),
      [['corpo', 'overflow']]
    );
    const body = pages[0].ops.filter((op: DrawOp): op is TextOp => op.kind === 'text' && op.elementId === 'corpo');
    assert.ok(body.every((op) => op.size === 14), 'a fonte do corpo não muda');
    matchSnapshot('certificado-nome-longo', pages);
  });
});
