// Box look and the group editor: background, border, rounded corners,
// padding and clipping of texts and groups (and the rounding of images
// and rectangles); groups that wrap their items, resizing a group without
// moving its items, aligning and spacing the items inside a group, and
// "Ajustar caixa".

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DrawOp, RectOp, TextOp } from './drawList';
import { alignChildren, applyBox, childrenSpacing, distributeChildren, elementsSpacing, locate, pageBounds, stackChildren, stackElements } from './editing';
import { roundedRectPath } from './geometry';
import { fitTextBoxes, layoutDocument, wrapContent } from './layout';
import { documentSchema, type GroupElement, type Page, type TemplateDocument, type TemplateDocumentInput } from './schema';
import { monoProvider } from './testing';

const fonts = monoProvider();
// Mono at 10 pt: every character 5 pt wide, a line 12 pt tall
const style = { fontFamily: 'Mono', fontSize: 10, color: '#222222' };
const ctx = { fonts, values: {} };

const docOf = (elements: unknown[]): TemplateDocument =>
  documentSchema.parse({ schemaVersion: 1, pages: [{ id: 'p1', elements }] } as TemplateDocumentInput);
const run = (doc: TemplateDocument, values: Record<string, string> = {}, assets = {}) => layoutDocument(doc, { fonts, values, assets });

const text = (id: string, content: string | { variable: string }, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'text',
  x: 0,
  y: 0,
  width: 100,
  height: 30,
  style,
  paragraphs: [{ runs: [typeof content === 'string' ? { text: content } : content] }],
  ...extra,
});
const square = (id: string, x: number, y: number, size = 20, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'polygon',
  sides: 4,
  x,
  y,
  width: size,
  height: size,
  fill: { color: '#ff0000' },
  ...extra,
});
const group = (id: string, children: unknown[], extra: Record<string, unknown> = {}) => ({ id, type: 'group', x: 0, y: 0, width: 100, height: 100, children, ...extra });

const rects = (ops: DrawOp[]) => ops.filter((op): op is RectOp => op.kind === 'rect');
const texts = (ops: DrawOp[]) => ops.filter((op): op is TextOp => op.kind === 'text');
const firstPage = (doc: TemplateDocument): Page => doc.pages[0];
const groupOf = (page: Page, id: string) => locate(page.elements, id)!.element as GroupElement;

describe('caixa de texto: fundo, borda, arredondamento, margem e corte', () => {
  it('fundo e borda atrás do texto, que entra pela margem interna', () => {
    const doc = docOf([
      text('t', 'oi', { background: { color: '#eeeeee' }, border: { color: '#000000', width: 1 }, radius: 4, padding: 5 }),
    ]);
    const { ops } = run(doc).pages[0];
    assert.equal(ops[0].kind, 'rect', 'o fundo vem antes do texto');
    const [box] = rects(ops);
    assert.deepEqual([box.x, box.y, box.width, box.height, box.radius], [0, 0, 100, 30, 4]);
    assert.equal(box.fill?.color, '#eeeeee');
    assert.equal(box.stroke?.width, 1);
    assert.equal(texts(ops)[0].x, 5, 'o texto começa depois da margem');
    assert.ok(!('clips' in ops[0]), 'sem corte, nenhuma área de corte');
  });

  it('caixa automática: o tamanho do texto mais a margem, e o fundo nela', () => {
    const doc = fitTextBoxes(docOf([text('t', 'abcd', { box: 'auto', padding: 4, background: { color: '#eeeeee' } })]), ctx);
    const el = firstPage(doc).elements[0];
    assert.deepEqual([el.width, el.height], [28, 20]);
    const [box] = rects(run(doc).pages[0].ops);
    assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 28, 20]);
    assert.ok(!('radius' in box), 'sem arredondamento, retângulo comum');
  });

  it('cortar conteúdo: as linhas levam a área da caixa', () => {
    const doc = docOf([text('t', 'um texto comprido', { clip: true, radius: 100 })]);
    const ops = texts(run(doc).pages[0].ops);
    assert.ok(ops.length > 0);
    for (const op of ops) {
      assert.equal(op.clips?.length, 1);
      // the rounding is limited to half the smaller side
      assert.deepEqual({ ...op.clips![0], matrix: undefined }, { id: 't', matrix: undefined, x: 0, y: 0, width: 100, height: 30, radius: 15 });
    }
  });
});

describe('arredondamento de imagem e retângulo', () => {
  it('retângulo (4 lados) arredondado vira um retângulo com raio; outros polígonos não', () => {
    const doc = docOf([square('q', 0, 0, 20, { radius: 6 }), { ...square('tri', 0, 0, 20, { radius: 6 }), sides: 3 }]);
    const ops = run(doc).pages[0].ops;
    assert.equal(ops[0].kind, 'rect');
    assert.equal((ops[0] as RectOp).radius, 6);
    assert.equal(ops[1].kind, 'polygon');
  });

  it('imagem arredondada é cortada pela caixa arredondada', () => {
    const doc = docOf([{ id: 'img', type: 'image', x: 10, y: 10, width: 40, height: 20, assetId: 'a', radius: 5 }]);
    const [op] = run(doc, {}, { a: { width: 2, height: 1 } }).pages[0].ops;
    assert.deepEqual(op.clips?.map((c) => [c.id, c.width, c.height, c.radius]), [['img', 40, 20, 5]]);
  });

  it('contorno arredondado: retas e curvas, raio limitado à metade do lado', () => {
    assert.equal(roundedRectPath({ x: 0, y: 0, width: 10, height: 10 }, 0).length, 5);
    const path = roundedRectPath({ x: 0, y: 0, width: 10, height: 4 }, 50);
    assert.equal(path.filter((c) => c.op === 'C').length, 4);
    assert.deepEqual(path[0], { op: 'M', x: 2, y: 0 }, 'raio 2 = metade da altura');
  });
});

describe('grupo: caixa, fundo e corte', () => {
  it('um grupo de antes da opção lê como tamanho fixo', () => {
    const doc = docOf([group('g', [square('a', 0, 0)])]);
    assert.equal(groupOf(firstPage(doc), 'g').box, 'fixed');
  });

  it('ajustar ao conteúdo: a caixa envolve os itens, que não saem do lugar na página', () => {
    const doc = docOf([group('g', [square('a', 5, 5), square('b', 40, 5)], { x: 10, y: 10, rotation: 90, box: 'auto' })]);
    const before = ['a', 'b'].map((id) => pageBounds(firstPage(doc), id));
    const fitted = fitTextBoxes(doc, ctx);
    const g = groupOf(firstPage(fitted), 'g');
    assert.deepEqual([g.width, g.height], [55, 20]);
    assert.deepEqual(
      g.children.map((c) => [c.x, c.y]),
      [
        [0, 0],
        [35, 0],
      ]
    );
    assert.deepEqual(['a', 'b'].map((id) => pageBounds(firstPage(fitted), id)), before);
    assert.equal(fitTextBoxes(fitted, ctx), fitted, 'já ajustado, nada muda');
  });

  it('no PDF, o fundo de um grupo automático acompanha o texto real', () => {
    const doc = docOf([
      group('g', [text('t', { variable: 'nome' }, { box: 'auto', width: 30, height: 12 })], { box: 'auto', padding: 2, background: { color: '#eeeeee' } }),
    ]);
    const [box] = rects(run(doc, { nome: 'abcdefgh' }).pages[0].ops);
    assert.deepEqual([box.x, box.y, box.width, box.height], [-2, -2, 44, 16]);
  });

  it('cortar conteúdo: os itens levam a área do grupo, por fora a dos grupos de fora', () => {
    const doc = docOf([group('outer', [group('inner', [square('a', 0, 0)], { clip: true, width: 10, height: 10 })], { clip: true })]);
    const [op] = run(doc).pages[0].ops;
    assert.deepEqual(op.clips?.map((c) => [c.id, c.width]), [
      ['outer', 100],
      ['inner', 10],
    ]);
  });

  it('redimensionar um grupo só move as bordas: os itens ficam no lugar', () => {
    const doc = docOf([group('g', [square('a', 30, 30)], { rotation: 30 })]);
    const page = firstPage(doc);
    const before = pageBounds(page, 'a');
    const g = groupOf(page, 'g');
    const resized = applyBox(g, { x: 20, y: 10, width: 60, height: 140, rotation: 30 });
    const next = { ...page, elements: [resized] };
    const after = pageBounds(next, 'a')!;
    for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(after[key] - before![key]) < 1e-6, key);
  });
});

describe('editor de grupo: alinhar e espaçar os itens', () => {
  const page = (extra: Record<string, unknown> = {}) =>
    firstPage(docOf([group('g', [square('a', 10, 10), square('b', 50, 40, 30), square('c', 30, 70, 10)], extra)]));

  it('alinha na caixa do grupo, dentro da margem interna', () => {
    const left = alignChildren(page({ padding: 5 }), 'g', 'left').page;
    assert.deepEqual(groupOf(left, 'g').children.map((c) => c.x), [5, 5, 5]);
    const center = alignChildren(page(), 'g', 'hcenter').page;
    assert.deepEqual(groupOf(center, 'g').children.map((c) => c.x + c.width / 2), [50, 50, 50]);
  });

  it('num grupo automático, alinha os itens entre si', () => {
    const bottom = alignChildren(page({ box: 'auto' }), 'g', 'bottom').page;
    assert.deepEqual(groupOf(bottom, 'g').children.map((c) => c.y + c.height), [80, 80, 80]);
  });

  it('lado a lado com espaço, e o espaço lido de volta', () => {
    const row = stackChildren(page(), 'g', 'horizontal', 10).page;
    const g = groupOf(row, 'g');
    assert.deepEqual(g.children.map((c) => c.x), [10, 60, 40], 'na ordem em que estavam na horizontal: a, c, b');
    assert.deepEqual(childrenSpacing(g), { axis: 'horizontal', gap: 10 });
    const column = stackChildren(page(), 'g', 'vertical', 0).page;
    assert.deepEqual(groupOf(column, 'g').children.map((c) => c.y), [10, 30, 60]);
  });

  it('distribuir deixa espaços iguais; itens bloqueados ficam', () => {
    const spread = groupOf(distributeChildren(page(), 'g', 'vertical').page, 'g');
    assert.deepEqual(childrenSpacing(spread)?.axis, 'vertical');
    const locked = firstPage(docOf([group('g', [square('a', 0, 0), square('b', 50, 0, 20, { locked: true })])]));
    const result = alignChildren(locked, 'g', 'right');
    assert.equal(result.ignored, 1);
    assert.deepEqual(groupOf(result.page, 'g').children.map((c) => c.x), [80, 50]);
  });

  it('itens sobrepostos nos dois eixos: sem espaçamento', () => {
    assert.equal(childrenSpacing(groupOf(firstPage(docOf([group('g', [square('a', 0, 0), square('b', 5, 5)])])), 'g')), null);
  });
});

describe('itens selecionados sem grupo: espaçar como no grupo', () => {
  const page = () => firstPage(docOf([square('a', 10, 10), square('b', 50, 40, 30), square('c', 30, 70, 10)]));
  const xs = (p: Page) => p.elements.map((el) => el.x);
  const ys = (p: Page) => p.elements.map((el) => el.y);

  it('empilha e põe lado a lado sem agrupar, e o espaço é lido de volta', () => {
    const column = stackElements(page(), ['a', 'b', 'c'], 'vertical', 5).page;
    assert.deepEqual(ys(column), [10, 35, 70], 'na ordem em que estavam na vertical: a, b, c');
    assert.deepEqual(xs(column), [10, 50, 30], 'o outro eixo fica');
    assert.ok(column.elements.every((el) => el.type !== 'group'), 'nenhum grupo criado');
    assert.deepEqual(elementsSpacing(column, ['a', 'b', 'c']), { axis: 'vertical', gap: 5 });
    const row = stackElements(page(), ['a', 'b', 'c'], 'horizontal', 10).page;
    assert.deepEqual(xs(row), [10, 60, 40], 'a, c, b');
  });

  it('só os selecionados se movem; ocultos ficam de fora e bloqueados ficam', () => {
    const p = firstPage(
      docOf([square('a', 0, 0), square('b', 100, 0, 20, { locked: true }), square('c', 200, 0), square('d', 300, 0, 20, { hidden: true }), square('e', 400, 0)])
    );
    const { page: next, ignored } = stackElements(p, ['a', 'b', 'c', 'd'], 'horizontal', 0);
    assert.equal(ignored, 1);
    assert.deepEqual(xs(next), [0, 100, 20, 300, 400], 'c encosta em a; b bloqueado, d oculto e e (fora da seleção) ficam');
  });

  it('itens dentro de um grupo se movem na página, considerando o grupo', () => {
    const p = firstPage(docOf([group('g', [square('a', 0, 0)], { x: 100, y: 100 }), square('b', 0, 0)]));
    const next = stackElements(p, ['b', 'a'], 'horizontal', 10).page;
    assert.equal(pageBounds(next, 'a')!.x, 30, 'a vai para depois de b, já na página');
    assert.equal(pageBounds(next, 'b')!.x, 0);
  });

  it('itens sobrepostos ou só um: sem espaçamento', () => {
    assert.equal(elementsSpacing(firstPage(docOf([square('a', 0, 0), square('b', 5, 5)])), ['a', 'b']), null);
    assert.equal(elementsSpacing(page(), ['a']), null);
  });
});

describe('ajustar caixa (uma vez; o modo continua)', () => {
  it('texto em caixa fixa: fica do tamanho do texto, ancorado pelo alinhamento', () => {
    const el = docOf([text('t', 'oi', { x: 10, y: 10, width: 200, height: 50 })]).pages[0].elements[0];
    const wrapped = wrapContent(el, ctx)!;
    assert.deepEqual([wrapped.x, wrapped.y, wrapped.width, wrapped.height], [10, 10, 10, 12]);
    assert.equal(wrapped.type === 'text' && wrapped.box, 'fixed');
  });

  it('texto que quebra linha mantém a largura e ajusta só a altura', () => {
    const el = docOf([text('t', 'aaaa bbbb cccc', { width: 30, height: 200 })]).pages[0].elements[0];
    const wrapped = wrapContent(el, ctx)!;
    assert.deepEqual([wrapped.width, wrapped.height], [30, 36]);
  });

  it('grupo fixo envolve os itens mais a margem, sem mudar de modo', () => {
    const el = docOf([group('g', [square('a', 10, 10)], { padding: 3 })]).pages[0].elements[0];
    const wrapped = wrapContent(el, ctx) as GroupElement;
    assert.deepEqual([wrapped.x, wrapped.y, wrapped.width, wrapped.height, wrapped.box], [7, 7, 26, 26, 'fixed']);
    assert.deepEqual([wrapped.children[0].x, wrapped.children[0].y], [3, 3]);
  });
});
