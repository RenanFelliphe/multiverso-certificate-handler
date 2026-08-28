// generator.js
// Etapa 3 — Módulo de geração do PDF.
//
// Carrega o template PDF, embute as fontes (Montserrat regular/negrito) com
// fontkit, monta o parágrafo do certificado a partir do texto-modelo do
// config.js (com {nome}/{curso}/{cargaHoraria} em negrito), faz o word-wrap
// dentro da largura máxima configurada, e desenha parágrafo + linha de
// data + bloco de assinatura sobre o template.

const fs = require('fs');
const { PDFDocument, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const config = require('./config');

/**
 * Divide o texto-modelo (com {nome}, {curso}, {cargaHoraria}) em uma lista
 * de "spans": trechos de texto com uma flag `bold` indicando se aquele
 * trecho deve ser desenhado em negrito (os valores substituídos) ou em
 * peso regular (o restante da frase).
 */
function montarSpans(templateStr, aluno) {
  const valores = {
    nome: aluno.nome,
    curso: aluno.curso,
    cargaHoraria: String(aluno.cargaHoraria),
  };
  const regex = /\{(nome|curso|cargaHoraria)\}/g;

  const spans = [];
  let ultimoIndice = 0;
  let match;

  while ((match = regex.exec(templateStr)) !== null) {
    if (match.index > ultimoIndice) {
      spans.push({ text: templateStr.slice(ultimoIndice, match.index), bold: false });
    }
    const chave = match[1];
    if (!(chave in valores) || valores[chave] === undefined || valores[chave] === '') {
      throw new Error(`placeholder {${chave}} sem valor correspondente no aluno`);
    }
    spans.push({ text: valores[chave], bold: true });
    ultimoIndice = regex.lastIndex;
  }
  if (ultimoIndice < templateStr.length) {
    spans.push({ text: templateStr.slice(ultimoIndice), bold: false });
  }

  return spans;
}

/**
 * Achata a lista de spans em uma lista de "palavras" (tokens), cada uma
 * carregando se pertence a um trecho em negrito. Espaços dentro de um
 * mesmo span viram separadores entre tokens; a fronteira entre dois spans
 * (ex: "...que " + "João" em negrito) não introduz espaço extra além do
 * que já existir no texto.
 */
function tokenizarPalavras(spans) {
  const tokens = [];
  for (const span of spans) {
    const palavras = span.text.split(' ').filter((p) => p !== '');
    for (const palavra of palavras) {
      tokens.push({ text: palavra, bold: span.bold });
    }
  }
  return tokens;
}

/**
 * Quebra uma lista de tokens (palavras com flag bold) em linhas, respeitando
 * `maxWidth`. Mede cada palavra na fonte correta (regular ou negrito) no
 * tamanho informado. Retorna um array de linhas, cada linha sendo um array
 * de tokens.
 */
function quebrarEmLinhas(tokens, fontRegular, fontBold, fontSize, maxWidth) {
  const larguraEspaco = fontRegular.widthOfTextAtSize(' ', fontSize);
  const linhas = [];
  let linhaAtual = [];
  let larguraAtual = 0;

  for (const token of tokens) {
    const fonte = token.bold ? fontBold : fontRegular;
    const larguraPalavra = fonte.widthOfTextAtSize(token.text, fontSize);

    if (linhaAtual.length === 0) {
      linhaAtual.push({ ...token, largura: larguraPalavra });
      larguraAtual = larguraPalavra;
      continue;
    }

    const larguraComPalavra = larguraAtual + larguraEspaco + larguraPalavra;
    if (larguraComPalavra <= maxWidth) {
      linhaAtual.push({ ...token, largura: larguraPalavra });
      larguraAtual = larguraComPalavra;
    } else {
      linhas.push(linhaAtual);
      linhaAtual = [{ ...token, largura: larguraPalavra }];
      larguraAtual = larguraPalavra;
    }
  }
  if (linhaAtual.length > 0) {
    linhas.push(linhaAtual);
  }

  return { linhas, larguraEspaco };
}

/**
 * Desenha as linhas (rich text, com trechos em negrito) na página, a partir
 * de (x, y) — y é o topo do bloco (baseline da primeira linha) — descendo
 * `lineHeight` a cada linha.
 */
function desenharLinhasRicas(page, linhas, { x, y, fontSize, lineHeight, color, align, maxWidth, larguraEspaco }) {
  const corRgb = rgb(color.r, color.g, color.b);

  linhas.forEach((linha, i) => {
    const larguraLinha =
      linha.reduce((soma, t) => soma + t.largura, 0) + larguraEspaco * (linha.length - 1);

    let cursorX = x;
    if (align === 'center') {
      cursorX = x + Math.max(0, (maxWidth - larguraLinha) / 2);
    }

    const linhaY = y - i * lineHeight;

    linha.forEach((token) => {
      page.drawText(token.text, {
        x: cursorX,
        y: linhaY,
        size: fontSize,
        font: token.font,
        color: corRgb,
      });
      cursorX += token.largura + larguraEspaco;
    });
  });
}

/**
 * Quebra um texto simples (sem trechos em negrito) em linhas dentro de
 * `maxWidth`, usando uma única fonte. Retorna array de strings.
 */
function quebrarTextoSimples(texto, font, fontSize, maxWidth) {
  const palavras = texto.split(' ').filter((p) => p !== '');
  const larguraEspaco = font.widthOfTextAtSize(' ', fontSize);

  const linhas = [];
  let linhaAtual = [];
  let larguraAtual = 0;

  for (const palavra of palavras) {
    const larguraPalavra = font.widthOfTextAtSize(palavra, fontSize);
    if (linhaAtual.length === 0) {
      linhaAtual.push(palavra);
      larguraAtual = larguraPalavra;
      continue;
    }
    const larguraComPalavra = larguraAtual + larguraEspaco + larguraPalavra;
    if (larguraComPalavra <= maxWidth) {
      linhaAtual.push(palavra);
      larguraAtual = larguraComPalavra;
    } else {
      linhas.push(linhaAtual.join(' '));
      linhaAtual = [palavra];
      larguraAtual = larguraPalavra;
    }
  }
  if (linhaAtual.length > 0) {
    linhas.push(linhaAtual.join(' '));
  }

  return linhas;
}

/**
 * Desenha texto simples (uma única fonte/peso) já quebrado em linhas,
 * a partir de (x, y) descendo lineHeight a cada linha. Suporta
 * align 'left' ou 'center' dentro de maxWidth.
 */
function desenharTextoSimples(page, linhas, font, { x, y, fontSize, lineHeight, color, align, maxWidth }) {
  const corRgb = rgb(color.r, color.g, color.b);
  linhas.forEach((linha, i) => {
    let linhaX = x;
    if (align === 'center') {
      const largura = font.widthOfTextAtSize(linha, fontSize);
      linhaX = x + Math.max(0, (maxWidth - largura) / 2);
    }
    page.drawText(linha, {
      x: linhaX,
      y: y - i * lineHeight,
      size: fontSize,
      font,
      color: corRgb,
    });
  });
}

/**
 * Gera o PDF do certificado de um aluno e retorna os bytes prontos para
 * salvar em disco. Lança erro (com mensagem descritiva) se algo falhar —
 * cabe a quem chamar decidir como tratar (ver index.js, Etapa 4/5).
 */
async function gerarCertificado(aluno) {
  // Carrega o template a cada chamada para garantir uma página "limpa"
  // por aluno (sem texto de aluno anterior sobreposto).
  const templateBytes = fs.readFileSync(config.paths.template);
  const pdfDoc = await PDFDocument.load(templateBytes);
  pdfDoc.registerFontkit(fontkit);

  const regularBytes = fs.readFileSync(config.paths.fonts.regular);
  const boldBytes = fs.readFileSync(config.paths.fonts.bold);
  const fontRegular = await pdfDoc.embedFont(regularBytes, { subset: true });
  const fontBold = await pdfDoc.embedFont(boldBytes, { subset: true });

  const paginas = pdfDoc.getPages();
  if (paginas.length === 0) {
    throw new Error('template PDF não contém nenhuma página');
  }
  const page = paginas[0];

  // --- Parágrafo principal (rich text: nome/curso/carga em negrito) ---
  const cfgP = config.paragrafo;
  const spans = montarSpans(cfgP.template, aluno);
  const tokens = tokenizarPalavras(spans);
  const { linhas, larguraEspaco } = quebrarEmLinhas(
    tokens,
    fontRegular,
    fontBold,
    cfgP.fontSize,
    cfgP.maxWidth
  );
  // Anexa a fonte correta a cada token (feito aqui, fora da função de wrap,
  // para manter quebrarEmLinhas livre de detalhes de desenho).
  linhas.forEach((linha) => {
    linha.forEach((token) => {
      token.font = token.bold ? fontBold : fontRegular;
    });
  });

  // Trava de segurança: nome/curso muito longos podem gerar mais linhas do
  // que a área reservada comporta, sobrepondo a linha de data. Em vez de
  // desenhar um PDF com texto sobreposto, falha esse aluno com um motivo
  // claro — cai no resumo de erros para revisão manual pontual, sem travar
  // o restante do lote.
  if (cfgP.maxLinhas && linhas.length > cfgP.maxLinhas) {
    throw new Error(
      `parágrafo do certificado ficou com ${linhas.length} linhas ` +
        `(máximo ${cfgP.maxLinhas}) — nome/curso longos demais para a área ` +
        `reservada; revisar manualmente ou ajustar config.js`
    );
  }

  desenharLinhasRicas(page, linhas, {
    x: cfgP.x,
    y: cfgP.y,
    fontSize: cfgP.fontSize,
    lineHeight: cfgP.lineHeight,
    color: cfgP.color,
    align: cfgP.align,
    maxWidth: cfgP.maxWidth,
    larguraEspaco,
  });

  // --- Linha "Cataguases, {data}" ---
  const cfgD = config.dataLinha;
  const textoData = `Cataguases, ${aluno.dataConclusao}`;
  const linhasData = cfgD.maxWidth
    ? quebrarTextoSimples(textoData, fontRegular, cfgD.fontSize, cfgD.maxWidth)
    : [textoData];
  desenharTextoSimples(page, linhasData, fontRegular, {
    x: cfgD.x,
    y: cfgD.y,
    fontSize: cfgD.fontSize,
    lineHeight: cfgD.fontSize * 1.3,
    color: cfgD.color,
    align: cfgD.align,
    maxWidth: cfgD.maxWidth,
  });

  // --- Bloco de assinatura (fixo, vem do config, não do CSV) ---
  const cfgA = config.assinatura;
  desenharTextoSimples(page, [cfgA.nome], fontBold, {
    x: cfgA.x,
    y: cfgA.y,
    fontSize: cfgA.fontSizeNome,
    lineHeight: cfgA.lineGap,
    color: cfgA.color,
    align: cfgA.align,
    maxWidth: cfgA.maxWidth,
  });

  const linhasCargo = cfgA.maxWidth
    ? quebrarTextoSimples(cfgA.cargo, fontRegular, cfgA.fontSizeCargo, cfgA.maxWidth)
    : [cfgA.cargo];
  desenharTextoSimples(page, linhasCargo, fontRegular, {
    x: cfgA.x,
    y: cfgA.y - cfgA.lineGap, // abaixo do nome
    fontSize: cfgA.fontSizeCargo,
    lineHeight: cfgA.fontSizeCargo * 1.3,
    color: cfgA.color,
    align: cfgA.align,
    maxWidth: cfgA.maxWidth,
  });

  return pdfDoc.save();
}

module.exports = {
  gerarCertificado,
  montarSpans,
  tokenizarPalavras,
  quebrarEmLinhas,
  quebrarTextoSimples,
};