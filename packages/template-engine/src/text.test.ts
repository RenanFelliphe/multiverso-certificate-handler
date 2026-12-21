// Text layout with the fake "Mono" font: at 10 pt a regular character
// (and a space) is 5 pt wide, a bold one 6 pt; line height 1.2 → 12 pt
// lines with the baseline 9 pt below the line's top.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TextOp } from './drawList';
import { textContentSchema, type Overflow, type TextContent } from './schema';
import { layoutText } from './text';
import { monoProvider } from './testing';

const fonts = monoProvider();

function content(input: unknown): TextContent {
  return textContentSchema.parse(input);
}

const para = (runs: unknown[], extra: Record<string, unknown> = {}) => ({ runs, ...extra });
const base = { fontFamily: 'Mono', fontSize: 10, color: '#000000' };

function lay(c: TextContent, width: number, height = 1000, overflow: Overflow = { mode: 'warn' }, values: Record<string, string> = {}) {
  return layoutText(c, width, height, overflow, { fonts, values });
}

const texts = (ops: { kind: string }[]) => ops.filter((op): op is TextOp => op.kind === 'text');
const summary = (ops: { kind: string }[]) => texts(ops).map((op) => [op.text, op.x, op.y]);

describe('quebra de linha', () => {
  it('quebra por palavra no limite da caixa', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'aaaa bbbb cccc' }])] }), 50);
    assert.deepEqual(summary(laid.ops), [
      ['aaaa bbbb', 0, 9],
      ['cccc', 0, 21],
    ]);
    assert.equal(laid.lineCount, 2);
    assert.equal(laid.height, 24);
  });

  it('cabe exatamente na largura', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'aaaa bbbb' }])] }), 45);
    assert.equal(laid.lineCount, 1);
  });

  it('palavra maior que a caixa quebra por caractere', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'abcdefghij xy' }])] }), 20);
    assert.deepEqual(summary(laid.ops).map((s) => s[0]), ['abcd', 'efgh', 'ij', 'xy']);
    assert.equal(laid.brokeWords, true);
  });

  it('junta espaços repetidos e ignora os do começo', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: '   a    b ' }])] }), 100);
    assert.deepEqual(summary(laid.ops), [['a b', 0, 9]]);
  });

  it('quebra de linha explícita e parágrafo vazio', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'a\nb' }]), para([]), para([{ text: 'c' }])] }), 100);
    assert.deepEqual(summary(laid.ops), [
      ['a', 0, 9],
      ['b', 0, 21],
      ['c', 0, 45],
    ]);
  });

  it('palavra que atravessa trechos com estilos diferentes não se separa', () => {
    const laid = lay(
      content({ style: base, paragraphs: [para([{ text: 'xx ' }, { variable: 'nome', style: { bold: true } }, { text: ', ok' }])] }),
      100,
      1000,
      { mode: 'warn' },
      { nome: 'Ana' }
    );
    // "xx " (15) + "Ana" bold (18) + ", ok" (20)
    assert.deepEqual(summary(laid.ops), [
      ['xx ', 0, 9],
      ['Ana', 15, 9],
      [', ok', 33, 9],
    ]);
    assert.equal(texts(laid.ops)[1].font.variant, 'bold');
  });
});

describe('alinhamento e parágrafo', () => {
  const text = (align: string, extra: Record<string, unknown> = {}) =>
    lay(content({ style: base, paragraphs: [para([{ text: 'aa bb cc dd' }], { align, ...extra })] }), 40);

  it('centro e direita', () => {
    // lines: "aa bb cc" (40) and "dd" (10)
    assert.deepEqual(summary(text('center').ops), [
      ['aa bb cc', 0, 9],
      ['dd', 15, 21],
    ]);
    assert.deepEqual(summary(text('right').ops), [
      ['aa bb cc', 0, 9],
      ['dd', 30, 21],
    ]);
  });

  it('justificado distribui o espaço, menos na última linha', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'aa bb cc dd' }], { align: 'justify' })] }), 45);
    // line 1 "aa bb cc" = 40 of 45: +2.5 per space
    assert.deepEqual(summary(laid.ops), [
      ['aa', 0, 9],
      ['bb', 17.5, 9],
      ['cc', 35, 9],
      ['dd', 0, 21],
    ]);
  });

  it('recuo da primeira linha e recuo esquerdo', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'aa bb cc dd' }], { indentFirstLine: 10, indentLeft: 5 })] }), 45);
    // first line avail 30: "aa bb" (25); next lines avail 40: "cc dd" (25)
    assert.deepEqual(summary(laid.ops), [
      ['aa bb', 15, 9],
      ['cc dd', 5, 21],
    ]);
  });

  it('altura de linha e espaço após o parágrafo', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'a' }], { lineHeight: 2, spaceAfter: 6 }), para([{ text: 'b' }])] }), 100);
    // line 1: 20 pt, baseline (20-10)/2+8 = 13; then 6 pt; line 2: 12 pt, baseline 9
    assert.deepEqual(summary(laid.ops), [
      ['a', 0, 13],
      ['b', 0, 35],
    ]);
    assert.equal(laid.height, 38);
  });

  it('alinhamento vertical no meio e na base', () => {
    const c = (verticalAlign: string) => content({ style: base, verticalAlign, paragraphs: [para([{ text: 'a' }])] });
    assert.equal(texts(lay(c('middle'), 100, 40).ops)[0].y, 14 + 9);
    assert.equal(texts(lay(c('bottom'), 100, 40).ops)[0].y, 28 + 9);
  });

  it('sublinhado e tachado viram linhas', () => {
    const laid = lay(content({ style: { ...base, underline: true, strike: true }, paragraphs: [para([{ text: 'abc' }])] }), 100);
    const lines = laid.ops.filter((op) => op.kind === 'line');
    assert.equal(lines.length, 2);
    assert.deepEqual(
      lines.map((l) => l.kind === 'line' && [l.x1, l.x2, l.y1]),
      [
        [0, 15, 10],
        [0, 15, 6.6],
      ]
    );
  });
});

describe('texto que não cabe', () => {
  const long = content({
    style: { ...base, fontSize: 20 },
    paragraphs: [para([{ text: 'aaaa ' }, { variable: 'nome' }])],
  });

  it('modo avisar marca o estouro', () => {
    const laid = lay(long, 100, 24, { mode: 'warn' }, { nome: 'bbbbbbbbbbbb cccc' });
    assert.equal(laid.lineCount, 3);
    assert.equal(laid.issues[0].code, 'overflow');
  });

  it('reduzir até caber acha o maior tamanho que cabe', () => {
    const laid = lay(long, 100, 24, { mode: 'shrink', minFontSize: 6 }, { nome: 'bbbbbbbbbbbb cccc' });
    assert.deepEqual(laid.issues, []);
    // at 10 pt: "aaaa bbbbbbbbbbbb" (85 pt) + "cccc" = two 12 pt lines = 24 pt; above 10 it no longer fits
    const size = texts(laid.ops)[0].size;
    assert.ok(size <= 10 && size >= 9.98, `tamanho ${size}`);
    assert.equal(laid.lineCount, 2);
  });

  it('reduzir até caber respeita o tamanho mínimo e avisa', () => {
    const laid = lay(long, 100, 24, { mode: 'shrink', minFontSize: 16 }, { nome: 'bbbbbbbbbbbb cccc dddd eeee ffff' });
    assert.equal(texts(laid.ops)[0].size, 16);
    assert.equal(laid.issues[0].code, 'overflow');
  });

  it('texto que já cabe não muda de tamanho', () => {
    const laid = lay(long, 1000, 100, { mode: 'shrink', minFontSize: 6 }, { nome: 'Ana' });
    assert.equal(laid.scale, 1);
    assert.equal(texts(laid.ops)[0].size, 20);
  });
});

describe('variáveis e fontes ausentes', () => {
  it('variável sem valor aparece como {nome} e avisa', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ variable: 'nome' }])] }), 100);
    assert.equal(texts(laid.ops)[0].text, '{nome}');
    assert.equal(laid.issues[0].code, 'missing_variable');
  });

  it('variação inexistente usa a regular e avisa; família inexistente avisa', () => {
    const laid = lay(content({ style: { ...base, italic: true }, paragraphs: [para([{ text: 'a' }])] }), 100);
    assert.equal(texts(laid.ops)[0].font.variant, 'regular');
    assert.equal(laid.issues[0].code, 'missing_font_variant');

    const missing = lay(content({ style: { ...base, fontFamily: 'Nada' }, paragraphs: [para([{ text: 'a' }])] }), 100);
    assert.equal(missing.ops.length, 0);
    assert.equal(missing.issues[0].code, 'missing_font');
  });
});
