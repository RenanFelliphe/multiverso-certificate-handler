// certificateReader.js
// Etapa 1 — Leitura e extração de nome/curso por página de um PDF de
// certificados unificado.
//
// Abre um PDF com múltiplos certificados (ex.: o arquivo assinado em lote
// pelo Portal de Assinaturas Certisign) e, para cada página, extrai o
// nome/curso do aluno a partir do texto renderizado — usando como
// referência o mesmo texto-modelo (`config.paragrafo.template`) que o
// `generator.js` usa para desenhar o parágrafo do certificado original.
// A extração não depende da ordem do CSV nem de numeração sequencial: o
// texto de cada página é a fonte da verdade sobre quem é o aluno daquele
// certificado.

const fs = require('fs');
const { PDFDocument } = require('pdf-lib');
const { PDFParse } = require('pdf-parse');
const config = require('./config');

/**
 * Escapa caracteres especiais de regex em um trecho de texto literal.
 */
function escaparRegex(texto) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Constrói, a partir do texto-modelo do parágrafo
 * (`config.paragrafo.template` — o mesmo usado por `generator.js` para
 * montar o certificado, ver `montarSpans`), uma regex com grupos de
 * captura nomeados `nome`, `curso` e `cargaHoraria` no lugar dos
 * placeholders `{nome}`, `{curso}`, `{cargaHoraria}`.
 *
 * Cada trecho literal do template tem seus espaços substituídos por
 * `\s+`: a extração de texto de um PDF insere quebras de linha nos pontos
 * onde a página foi renderizada (que não são necessariamente os mesmos
 * pontos de wrap usados na geração), então a regex precisa casar
 * independentemente de onde o texto foi quebrado em linhas. Se o texto do
 * certificado mudar no `config.js` no futuro, a extração acompanha
 * automaticamente — não há uma segunda regex mantida à parte.
 */
function construirRegexTemplate(templateStr) {
  const partesComPlaceholders = templateStr.split(/(\{nome\}|\{curso\}|\{cargaHoraria\})/g);

  let regexStr = '';
  for (const parte of partesComPlaceholders) {
    const placeholder = parte.match(/^\{(nome|curso|cargaHoraria)\}$/);
    if (placeholder) {
      // Captura preguiçosa: para no primeiro ponto em que o restante do
      // template (o próximo trecho literal) voltar a bater.
      regexStr += `(?<${placeholder[1]}>[\\s\\S]+?)`;
    } else if (parte) {
      regexStr += escaparRegex(parte).replace(/\s+/g, '\\s+');
    }
  }

  return new RegExp(regexStr);
}

/**
 * Aplica a regex do template ao texto de uma página e retorna
 * `{ nome, curso }` (com espaços/quebras de linha internos normalizados
 * para um único espaço) ou `null` se o texto da página não bater com o
 * padrão esperado (ex.: página de protocolo/QR Code, página em branco,
 * certificado fora do padrão).
 */
function extrairNomeCurso(textoPagina, regexTemplate) {
  const match = regexTemplate.exec(textoPagina || '');
  if (!match || !match.groups) {
    return null;
  }

  const normalizar = (valor) => String(valor || '').replace(/\s+/g, ' ').trim();

  const nome = normalizar(match.groups.nome);
  const curso = normalizar(match.groups.curso);

  if (nome === '' || curso === '') {
    return null;
  }

  return { nome, curso };
}

/**
 * Lê um PDF com múltiplos certificados (um por página) e extrai nome/curso
 * de cada um, a partir do texto renderizado na página.
 *
 * Retorna um array `[{ indice, nome, curso, falhaExtracao }]`, na mesma
 * ordem das páginas do PDF. `indice` é 0-based, compatível diretamente com
 * `PDFDocument.copyPages` do pdf-lib (usado na Etapa 2 para gravar as
 * páginas). Páginas onde a extração falhar entram no array com
 * `nome`/`curso` `null` e `falhaExtracao: true`, para a Etapa 5 tratar sem
 * interromper o lote.
 */
async function lerCertificados(caminhoPdf) {
  if (!fs.existsSync(caminhoPdf)) {
    throw new Error(`arquivo não encontrado: ${caminhoPdf}`);
  }

  const stats = fs.statSync(caminhoPdf);
  if (!stats.isFile()) {
    throw new Error(`caminho informado não é um arquivo: ${caminhoPdf}`);
  }

  const bytes = fs.readFileSync(caminhoPdf);

  // pdf-lib: fonte da verdade para o total de páginas — a mesma lib que a
  // Etapa 2 usa para copiar/gravar páginas, mantendo uma única forma de
  // "contar páginas" no projeto (em vez de confiar apenas no total que a
  // biblioteca de extração de texto reporta).
  //
  // Etapa 5: o erro nativo do pdf-lib para um arquivo corrompido/renomeado
  // (ex.: "Failed to parse PDF document (line:2 col:0 offset=10): No PDF
  // header found") é técnico e pouco acionável para quem está rodando o
  // comando. Ele é envolvido aqui numa mensagem que deixa claro qual
  // arquivo falhou e que o problema é o PDF em si não ser válido — sem
  // mascarar a causa original, que continua anexada à mensagem.
  let pdfDoc;
  try {
    pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch (err) {
    throw new Error(
      `arquivo de entrada não é um PDF válido (${caminhoPdf}): ${err.message}`
    );
  }
  const totalPaginas = pdfDoc.getPageCount();

  if (totalPaginas === 0) {
    throw new Error('PDF não contém nenhuma página');
  }

  const regexTemplate = construirRegexTemplate(config.paragrafo.template);

  const parser = new PDFParse({ data: bytes });
  let textoPorPagina;
  try {
    const resultado = await parser.getText();
    textoPorPagina = resultado.pages;
  } catch (err) {
    throw new Error(`falha ao extrair texto do PDF (${caminhoPdf}): ${err.message}`);
  } finally {
    await parser.destroy();
  }

  if (textoPorPagina.length !== totalPaginas) {
    throw new Error(
      `total de páginas divergente entre pdf-lib (${totalPaginas}) e a ` +
        `extração de texto (${textoPorPagina.length}) — arquivo pode estar corrompido`
    );
  }

  return textoPorPagina.map((pagina) => {
    const indice = pagina.num - 1; // pdf-parse é 1-based; alinhar com pdf-lib (0-based)
    const extraido = extrairNomeCurso(pagina.text, regexTemplate);

    if (!extraido) {
      return { indice, nome: null, curso: null, falhaExtracao: true };
    }

    return { indice, nome: extraido.nome, curso: extraido.curso, falhaExtracao: false };
  });
}

module.exports = {
  lerCertificados,
  construirRegexTemplate,
  extrairNomeCurso,
};