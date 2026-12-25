// Text layout with the fake "Mono" font: at 10 pt a regular character
// (and a space) is 5 pt wide, a bold one 6 pt; line height 1.2 → 12 pt
// lines with the baseline 9 pt below the line's top.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TextOp } from './drawList';
import { textContentSchema, type TextContent } from './schema';
import { layoutText, type TextBoxOptions } from './text';
import { monoProvider } from './testing';

const fonts = monoProvider();

function content(input: unknown): TextContent {
  return textContentSchema.parse(input);
}

const para = (runs: unknown[], extra: Record<string, unknown> = {}) => ({ runs, ...extra });
const base = { fontFamily: 'Mono', fontSize: 10, color: '#000000' };

const FIXED: TextBoxOptions = { box: 'fixed', wrap: 'word' };

function lay(c: TextContent, width: number, height = 1000, options: TextBoxOptions = FIXED, values: Record<string, string> = {}) {
  return layoutText(c, width, height, options, { fonts, values });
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

  it('por palavra, palavra maior que a caixa fica inteira (sai da caixa) e avisa', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'abcdefghij xy' }])] }), 20);
    assert.deepEqual(summary(laid.ops).map((s) => s[0]), ['abcdefghij', 'xy']);
    assert.equal(laid.brokeWords, false);
    assert.deepEqual(laid.issues.map((i) => i.code), ['overflow']);
  });

  it('por palavra com breakLongWords (células de tabela), a palavra longa quebra por caractere', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'abcdefghij xy' }])] }), 20, 1000, { ...FIXED, breakLongWords: true });
    assert.deepEqual(summary(laid.ops).map((s) => s[0]), ['abcd', 'efgh', 'ij', 'xy']);
    assert.equal(laid.brokeWords, true);
    assert.deepEqual(laid.issues, []);
  });

  it('por letra, completa a linha no meio da palavra', () => {
    // 50 pt = 10 characters: "aaaaaa" + space + "bbb" fill the first line
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'aaaaaa bbbbbb' }])] }), 50, 1000, { box: 'fixed', wrap: 'char' });
    assert.deepEqual(summary(laid.ops), [
      ['aaaaaa bbb', 0, 9],
      ['bbb', 0, 21],
    ]);
    assert.deepEqual(laid.issues, []);
  });

  it('por letra, palavra longa ocupa quantas linhas precisar, sem aviso', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'abcdefghij' }])] }), 20, 1000, { box: 'fixed', wrap: 'char' });
    assert.deepEqual(summary(laid.ops).map((s) => s[0]), ['abcd', 'efgh', 'ij']);
    assert.deepEqual(laid.issues, []);
  });

  it('por letra, a linha que cai num espaço não começa com ele', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'aaaa bbbb' }])] }), 25, 1000, { box: 'fixed', wrap: 'char' });
    assert.deepEqual(summary(laid.ops).map((s) => s[0]), ['aaaa', 'bbbb']);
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
      FIXED,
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

describe('caixa fixa: texto que não cabe', () => {
  const long = content({
    style: { ...base, fontSize: 20 },
    paragraphs: [para([{ text: 'aaaa ' }, { variable: 'nome' }])],
  });

  it('mais alto que a caixa: avisa, e a fonte não muda', () => {
    const laid = lay(long, 100, 24, FIXED, { nome: 'bbbbbbbbbbbb cccc' });
    assert.equal(laid.issues[0].code, 'overflow');
    assert.ok(texts(laid.ops).every((op) => op.size === 20));
  });

  it('a caixa é a dada', () => {
    assert.deepEqual(lay(long, 100, 24, FIXED, { nome: 'Ana' }).box, { x: 0, y: 0, width: 100, height: 24 });
  });
});

describe('caixa variável', () => {
  const AUTO: TextBoxOptions = { box: 'auto', wrap: 'word' };
  const text = (align: string, verticalAlign = 'top') =>
    content({ style: base, verticalAlign, paragraphs: [para([{ text: 'aaaa bbbb cccc' }], { align })] });

  it('não quebra a linha: a caixa toma o tamanho do texto, sem aviso e sem mudar a fonte', () => {
    const laid = lay(text('left'), 20, 5, AUTO);
    assert.deepEqual(summary(laid.ops), [['aaaa bbbb cccc', 0, 9]]);
    assert.deepEqual(laid.box, { x: 0, y: 0, width: 70, height: 12 });
    assert.deepEqual(laid.issues, []);
    assert.equal(texts(laid.ops)[0].size, 10);
  });

  it('cresce a partir da âncora: centro para os dois lados, direita para a esquerda', () => {
    assert.equal(lay(text('center'), 100, 12, AUTO).box!.x, 15);
    assert.equal(texts(lay(text('center'), 100, 12, AUTO).ops)[0].x, 15);
    assert.equal(lay(text('right'), 100, 12, AUTO).box!.x, 30);
    assert.equal(lay(text('justify'), 100, 12, AUTO).box!.x, 0);
  });

  it('na vertical, pelo alinhamento vertical', () => {
    assert.equal(lay(text('left', 'middle'), 100, 40, AUTO).box!.y, 14);
    assert.equal(texts(lay(text('left', 'middle'), 100, 40, AUTO).ops)[0].y, 14 + 9);
    assert.equal(lay(text('left', 'bottom'), 100, 40, AUTO).box!.y, 28);
  });

  it('quebras explícitas viram linhas; a largura é a da maior', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'aa\nbbbbbb' }], { align: 'center' })] }), 30, 24, AUTO);
    assert.deepEqual(laid.box, { x: 0, y: 0, width: 30, height: 24 });
    assert.deepEqual(summary(laid.ops), [
      ['aa', 10, 9],
      ['bbbbbb', 0, 21],
    ]);
  });
});

describe('data/duração no meio ou no início da frase', () => {
  const values = { edicao_data: 'dias 04 e 11 de março de 2026' };
  const first = (runs: unknown[]) => texts(lay(content({ style: base, paragraphs: [para(runs)] }), 1000, 1000, FIXED, values).ops)[0].text;

  it('fica em minúscula no meio da frase', () => {
    assert.equal(first([{ text: 'nos ' }, { variable: 'edicao_data' }]), 'nos dias 04 e 11 de março de 2026');
  });

  it('ganha maiúscula ao abrir o parágrafo ou depois de um ponto final', () => {
    assert.equal(first([{ variable: 'edicao_data' }]), 'Dias 04 e 11 de março de 2026');
    assert.equal(first([{ text: 'Curso concluído. ' }, { variable: 'edicao_data' }]), 'Curso concluído. Dias 04 e 11 de março de 2026');
  });

  it('outras variáveis não mudam', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ variable: 'nome' }])] }), 1000, 1000, FIXED, { nome: 'ana' });
    assert.equal(texts(laid.ops)[0].text, 'ana');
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

describe('espaçamento entre letras e palavras', () => {
  it('entre letras: cada caractere sozinho, avançando a largura + o espaçamento', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'ab c' }], { letterSpacing: 2 })] }), 100);
    assert.deepEqual(summary(laid.ops), [
      ['a', 0, 9],
      ['b', 7, 9],
      ['c', 21, 9],
    ]);
  });

  it('entre letras: centraliza sem contar o espaçamento depois do último caractere', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'ab' }], { align: 'center', letterSpacing: 2 })] }), 20);
    // visível: 5 + 2 + 5 = 12 → sobra 8, começa em 4
    assert.deepEqual(summary(laid.ops), [
      ['a', 4, 9],
      ['b', 11, 9],
    ]);
  });

  it('entre palavras: soma ao espaço e conta na quebra de linha', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'aa bb cc' }], { wordSpacing: 5 })] }), 30);
    assert.deepEqual(summary(laid.ops), [
      ['aa', 0, 9],
      ['bb', 20, 9],
      ['cc', 0, 21],
    ]);
  });

  it('caixa variável cresce com o espaçamento', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'ab cd' }], { letterSpacing: 1, wordSpacing: 3 })] }), 0, 0, { box: 'auto', wrap: 'char' });
    // 4 letras × 5 + 5 espaços de letra (4 + o do espaço) − 1 final + espaço 5 + 3
    assert.equal(laid.box?.width, 20 + 5 - 1 + 5 + 3);
  });
});

describe('tamanho variável (fitText)', () => {
  const FIT: TextBoxOptions = { box: 'fixed', wrap: 'word', fit: true };

  it('a caixa maior aumenta o texto, a menor diminui', () => {
    const c = content({ style: base, paragraphs: [para([{ text: 'abcd' }])] });
    // 4 letras de 0,5 em; linha de 1,2 em → cabe pela largura: 100 / 2 = 50 pt
    const big = lay(c, 100, 1000, FIT);
    assert.ok(Math.abs(texts(big.ops)[0].size - 50) < 0.1, String(texts(big.ops)[0].size));
    const small = lay(c, 20, 1000, FIT);
    assert.ok(Math.abs(texts(small.ops)[0].size - 10) < 0.1, String(texts(small.ops)[0].size));
    assert.deepEqual(small.issues, []);
  });

  it('a altura também limita, e o texto cabe sem aviso', () => {
    const c = content({ style: base, paragraphs: [para([{ text: 'ab' }])] });
    const laid = lay(c, 1000, 24, FIT);
    // linha = 1,2 × tamanho ≤ 24 → 20 pt
    assert.ok(Math.abs(texts(laid.ops)[0].size - 20) < 0.1, String(texts(laid.ops)[0].size));
    assert.ok(laid.height <= 24.01);
    assert.deepEqual(laid.issues, []);
  });

  it('mantém a proporção entre os trechos', () => {
    const c = content({ style: base, paragraphs: [para([{ text: 'ab' }, { text: 'cd', style: { fontSize: 20 } }])] });
    const laid = lay(c, 300, 1000, FIT);
    const [first, second] = texts(laid.ops);
    assert.ok(Math.abs(second.size / first.size - 2) < 0.001);
    assert.ok(laid.scale > 1);
  });
});

describe('altura automática', () => {
  it('mantém a largura, quebra a linha e a altura é a do texto', () => {
    const laid = lay(content({ style: base, paragraphs: [para([{ text: 'aaaa bbbb cccc' }])] }), 50, 5, { box: 'autoHeight', wrap: 'word' });
    assert.equal(laid.lineCount, 2);
    assert.deepEqual(laid.box, { x: 0, y: 0, width: 50, height: 24 });
    assert.deepEqual(laid.issues, []);
  });

  it('com alinhamento vertical na base, cresce para cima', () => {
    const laid = lay(content({ style: base, verticalAlign: 'bottom', paragraphs: [para([{ text: 'aaaa bbbb cccc' }])] }), 50, 12, { box: 'autoHeight', wrap: 'word' });
    assert.equal(laid.box?.y, -12);
  });
});
