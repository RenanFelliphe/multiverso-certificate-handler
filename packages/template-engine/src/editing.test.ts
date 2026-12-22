// Editor operations (M9): grouping keeps the look, alignment rules of
// design §8, distribution, resizing with rotation, tables and variables.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  alignElements,
  applyBox,
  cellAt,
  distributeElements,
  duplicateElements,
  expandRange,
  groupElements,
  insertTableColumn,
  insertTableRow,
  locate,
  mergeCells,
  moveElements,
  moveInTree,
  moveLineEnd,
  moveTableDivider,
  pageBounds,
  removeTableColumn,
  removeTableRow,
  renameVariable,
  reorderElements,
  resizeBox,
  ungroupElement,
  unmergeCell,
  variableUsage,
  worldMatrix,
} from './editing';
import { apply } from './geometry';
import { layoutDocument } from './layout';
import { documentSchema, type Page, type TableElement, type TemplateDocument } from './schema';
import { monoProvider } from './testing';

const style = { fontFamily: 'Mono', fontSize: 10, color: '#222222' };
const fullStyle = { ...style, bold: false, italic: false, underline: false, strike: false };

const rect = (id: string, x: number, y: number, width: number, height: number, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'ellipse',
  x,
  y,
  width,
  height,
  fill: { color: '#ff0000' },
  ...extra,
});

function docOf(elements: unknown[], extra: Record<string, unknown> = {}): TemplateDocument {
  return documentSchema.parse({ schemaVersion: 1, ...extra, pages: [{ id: 'p1', elements }] });
}

/** Every drawn operation, with its geometry mapped to the page (to compare looks). */
function look(doc: TemplateDocument, page: Page) {
  const layout = layoutDocument({ ...doc, pages: [page] }, { fonts: monoProvider(), values: {}, assets: {} });
  return layout.pages[0].ops.map((op) => {
    const corners =
      op.kind === 'ellipse'
        ? [apply(op.matrix, op.cx - op.rx, op.cy - op.ry), apply(op.matrix, op.cx + op.rx, op.cy + op.ry)]
        : op.kind === 'text'
          ? [apply(op.matrix, op.x, op.y)]
          : [];
    return { kind: op.kind, opacity: Math.round(op.opacity * 1000) / 1000, at: corners.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]) };
  });
}

describe('agrupar e desagrupar', () => {
  const doc = docOf([rect('a', 10, 10, 50, 20, { rotation: 30 }), rect('b', 100, 50, 40, 40), rect('c', 300, 300, 10, 10)]);

  it('o grupo envolve os itens, fica no lugar do mais à frente e nada muda na tela', () => {
    const page = groupElements(doc.pages[0], ['a', 'b'], 'g')!;
    assert.deepEqual(
      page.elements.map((e) => e.id),
      ['g', 'c']
    );
    const group = page.elements[0];
    assert.equal(group.type, 'group');
    const bounds = pageBounds(doc.pages[0], 'a')!;
    assert.equal(group.x, bounds.x);
    assert.deepEqual(look(doc, page), look(doc, doc.pages[0]));
  });

  it('itens de pais diferentes não agrupam', () => {
    const grouped = groupElements(doc.pages[0], ['a', 'b'], 'g')!;
    assert.equal(groupElements(grouped, ['a', 'c'], 'h'), null);
  });

  it('desagrupar um grupo girado e transparente mantém a aparência', () => {
    let page = groupElements(doc.pages[0], ['a', 'b'], 'g')!;
    page = { ...page, elements: page.elements.map((e) => (e.id === 'g' ? { ...e, rotation: 45, opacity: 0.5 } : e)) };
    const before = look(doc, page);
    const result = ungroupElement(page, 'g')!;
    assert.deepEqual(result.childIds, ['a', 'b']);
    assert.deepEqual(
      result.page.elements.map((e) => e.id),
      ['a', 'b', 'c']
    );
    assert.deepEqual(look(doc, result.page), before);
    assert.equal(locate(result.page.elements, 'a')!.element.rotation, 75);
  });

  it('arrastar nas camadas para dentro de um grupo girado mantém a posição na página', () => {
    let page = groupElements(doc.pages[0], ['a', 'b'], 'g')!;
    page = { ...page, elements: page.elements.map((e) => (e.id === 'g' ? { ...e, rotation: 90 } : e)) };
    const before = look(doc, page);
    const moved = moveInTree(page, 'c', 'a', 'before');
    assert.deepEqual(
      locate(moved.elements, 'g')!.element.type === 'group' && (locate(moved.elements, 'g')!.element as { children: { id: string }[] }).children.map((c) => c.id),
      ['c', 'a', 'b']
    );
    // c was in front of the group; now it's inside it, below a: compare positions only
    const at = (ops: ReturnType<typeof look>, index: number) => ops[index].at;
    assert.deepEqual(at(look(doc, moved), 0), at(before, 2));
    assert.equal(moveInTree(page, 'g', 'a', 'inside'), page, 'grupo não entra em si mesmo');
  });
});

describe('mover, redimensionar, ordem', () => {
  it('mover dentro de um grupo girado segue o eixo da página; bloqueado não se move', () => {
    let page = groupElements(docOf([rect('a', 0, 0, 10, 10), rect('b', 50, 0, 10, 10, { locked: true })]).pages[0], ['a', 'b'], 'g')!;
    page = { ...page, elements: page.elements.map((e) => (e.id === 'g' ? { ...e, rotation: 90 } : e)) };
    const before = pageBounds(page, 'a')!;
    const { page: moved, ignored } = moveElements(page, ['a', 'b'], 5, 0);
    const after = pageBounds(moved, 'a')!;
    assert.equal(ignored, 1);
    assert.ok(Math.abs(after.x - before.x - 5) < 1e-6 && Math.abs(after.y - before.y) < 1e-6);
  });

  it('a alça oposta fica parada, também com o elemento girado', () => {
    const box = { x: 100, y: 100, width: 80, height: 40, rotation: 90 };
    const anchor = (b: typeof box) => apply(worldMatrixOf(b), 0, 0); // the nw corner stays when dragging se
    const next = resizeBox(box, 'se', 20, 10, false);
    assert.deepEqual([next.width, next.height], [100, 50]);
    const [x0, y0] = anchor(box);
    const [x1, y1] = anchor(next);
    assert.ok(Math.abs(x0 - x1) < 1e-6 && Math.abs(y0 - y1) < 1e-6);
    const square = resizeBox({ x: 0, y: 0, width: 100, height: 50, rotation: 0 }, 'se', 100, 0, true);
    assert.deepEqual([square.width, square.height], [200, 100]);
    assert.equal(resizeBox(box, 'e', -500, 0, false).width, 1, 'não inverte nem some');
  });

  it('linha: redimensionar escala os pontos; arrastar a ponta refaz a caixa', () => {
    const doc = docOf([{ id: 'l', type: 'line', x: 10, y: 10, width: 100, height: 0, from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, stroke: { color: '#000000', width: 1 } }]);
    const line = doc.pages[0].elements[0];
    const scaled = applyBox(line, { x: 10, y: 10, width: 50, height: 0, rotation: 0 });
    assert.deepEqual(scaled.type === 'line' && scaled.to, { x: 50, y: 0 });
    const page = moveLineEnd(doc.pages[0], 'l', 'to', [10, 60]);
    const moved = page.elements[0];
    assert.deepEqual(moved.type === 'line' && [moved.x, moved.y, moved.width, moved.height, moved.from, moved.to], [10, 10, 0, 50, { x: 0, y: 0 }, { x: 0, y: 50 }]);
  });

  it('trazer para frente, enviar para trás, duplicar logo acima', () => {
    const page = docOf([rect('a', 0, 0, 1, 1), rect('b', 0, 0, 1, 1), rect('c', 0, 0, 1, 1)]).pages[0];
    const ids = (p: Page) => p.elements.map((e) => e.id).join('');
    assert.equal(ids(reorderElements(page, ['a'], 'forward')), 'bac');
    assert.equal(ids(reorderElements(page, ['a'], 'front')), 'bca');
    assert.equal(ids(reorderElements(page, ['c'], 'backward')), 'acb');
    assert.equal(ids(reorderElements(page, ['b', 'c'], 'back')), 'bca');
    const dup = duplicateElements(page, ['a'], () => 'x');
    assert.equal(ids(dup.page), 'axbc');
    assert.deepEqual([dup.page.elements[1].x, dup.page.elements[1].y], [10, 10]);
  });
});

describe('alinhar e distribuir (design §8)', () => {
  const doc = docOf([rect('a', 10, 10, 20, 20), rect('b', 100, 40, 40, 40), rect('c', 400, 100, 20, 20, { locked: true })]);

  it('1 item alinha à página', () => {
    const { page } = alignElements(doc, doc.pages[0], ['a'], 'right');
    assert.equal(page.elements[0].x, 842 - 20);
    const centered = alignElements(doc, doc.pages[0], ['b'], 'vcenter').page;
    assert.equal(centered.elements[1].y, (595 - 40) / 2);
  });

  it('2 ou mais alinham entre si; bloqueado é contado e não se move', () => {
    const { page, ignored } = alignElements(doc, doc.pages[0], ['a', 'b', 'c'], 'left');
    assert.equal(ignored, 1);
    assert.deepEqual(
      page.elements.map((e) => e.x),
      [10, 10, 400]
    );
    const bottom = alignElements(doc, doc.pages[0], ['a', 'b'], 'bottom').page;
    assert.deepEqual(
      bottom.elements.slice(0, 2).map((e) => e.y + e.height),
      [80, 80]
    );
  });

  it('elemento girado usa a caixa girada', () => {
    const rotated = docOf([rect('a', 0, 0, 100, 20, { rotation: 90 })]);
    const page = alignElements(rotated, rotated.pages[0], ['a'], 'left').page;
    assert.ok(Math.abs(pageBounds(page, 'a')!.x) < 1e-6);
  });

  it('distribuir exige 3 e deixa espaços iguais', () => {
    const d = docOf([rect('a', 0, 0, 10, 10), rect('b', 15, 0, 30, 10), rect('c', 100, 0, 10, 10)]);
    const { page } = distributeElements(d.pages[0], ['c', 'a', 'b'], 'horizontal');
    const [a, b, c] = page.elements;
    assert.equal(b.x - (a.x + a.width), c.x - (b.x + b.width));
    assert.equal(distributeElements(d.pages[0], ['a', 'b'], 'horizontal').page, d.pages[0]);
  });
});

describe('tabelas (T7)', () => {
  const table = (): TableElement =>
    documentSchema.parse({
      schemaVersion: 1,
      pages: [{ id: 'p', elements: [{ id: 't', type: 'table', x: 0, y: 0, width: 300, height: 60, columns: [100, 100, 100], rows: [20, 20, 20], cells: [], style }] }],
    }).pages[0].elements[0] as TableElement;
  const withText = (t: TableElement, row: number, col: number, text: string): TableElement => ({
    ...t,
    cells: [
      ...t.cells,
      { row, col, rowSpan: 1, colSpan: 1, content: { style: fullStyle, verticalAlign: 'top' as const, paragraphs: [{ runs: [{ text }], align: 'left' as const, indentFirstLine: 0, indentLeft: 0, lineHeight: 1.2, spaceAfter: 0 }] } },
    ],
  });

  it('mesclar junta os textos e desfazer volta a 1×1', () => {
    let t = withText(withText(table(), 0, 0, 'A'), 0, 1, 'B');
    t = mergeCells(t, { row1: 0, col1: 1, row2: 1, col2: 0 });
    assert.equal(t.cells.length, 1);
    assert.deepEqual([t.cells[0].rowSpan, t.cells[0].colSpan], [2, 2]);
    assert.deepEqual(
      t.cells[0].content!.paragraphs.map((p) => (p.runs[0] as { text: string }).text),
      ['A', 'B']
    );
    assert.deepEqual(cellAt(t, 1, 1), t.cells[0]);
    const back = unmergeCell(t, 1, 1);
    assert.deepEqual([back.cells[0].rowSpan, back.cells[0].colSpan], [1, 1]);
  });

  it('a seleção cresce até não cortar uma célula mesclada', () => {
    const t = mergeCells(table(), { row1: 0, col1: 1, row2: 1, col2: 2 });
    assert.deepEqual(expandRange(t, { row1: 1, col1: 0, row2: 1, col2: 1 }), { row1: 0, col1: 0, row2: 1, col2: 2 });
  });

  it('inserir e remover linha/coluna ajusta as mesclagens e a caixa', () => {
    let t = mergeCells(table(), { row1: 0, col1: 0, row2: 1, col2: 0 });
    t = insertTableRow(t, 1, 30);
    assert.deepEqual(t.rows, [20, 30, 20, 20]);
    assert.equal(t.cells[0].rowSpan, 3);
    assert.equal(t.height, 90);
    t = removeTableRow(t, 0);
    assert.deepEqual([t.cells[0].row, t.cells[0].rowSpan], [0, 2]);
    t = insertTableColumn(t, 0);
    assert.deepEqual([t.columns.length, t.cells[0].col, t.width], [4, 1, 400]);
    t = removeTableColumn(t, 1);
    assert.equal(t.cells.length, 0, 'a célula mesclada de uma coluna só some com a coluna');
    assert.equal(removeTableColumn({ ...t, columns: [50] }, 0).columns.length, 1, 'não remove a última');
  });

  it('arrastar a divisa troca largura com a vizinha; a última muda o tamanho', () => {
    const t = moveTableDivider(table(), 'column', 0, 30);
    assert.deepEqual([t.columns, t.width], [[130, 70, 100], 300]);
    assert.deepEqual(moveTableDivider(table(), 'column', 0, 500).columns, [195, 5, 100]);
    assert.equal(moveTableDivider(table(), 'row', 2, 10).height, 70);
  });
});

describe('variáveis', () => {
  it('renomear muda definição, etiquetas e composições', () => {
    const doc = docOf(
      [{ id: 't', type: 'text', x: 0, y: 0, width: 100, height: 20, style, paragraphs: [{ runs: [{ variable: 'cidade' }, { variable: 'local' }] }] }],
      {
        variables: [
          { name: 'cidade', source: { kind: 'fixed', value: 'Cataguases' } },
          { name: 'local', source: { kind: 'composition', template: '{cidade}, {data_conclusao}' } },
        ],
      }
    );
    assert.deepEqual(variableUsage(doc, 'cidade'), { tags: 1, compositions: ['local'] });
    const renamed = renameVariable(doc, 'cidade', 'municipio');
    assert.deepEqual(variableUsage(renamed, 'cidade'), { tags: 0, compositions: [] });
    assert.deepEqual(variableUsage(renamed, 'municipio'), { tags: 1, compositions: ['local'] });
    assert.equal(renamed.variables[0].name, 'municipio');
    assert.equal(renamed.variables[1].source.kind === 'composition' && renamed.variables[1].source.template, '{municipio}, {data_conclusao}');
  });
});

function worldMatrixOf(box: { x: number; y: number; width: number; height: number; rotation: number }) {
  const page = docOf([rect('x', box.x, box.y, box.width, box.height, { rotation: box.rotation })]).pages[0];
  return worldMatrix(page, 'x')!;
}
