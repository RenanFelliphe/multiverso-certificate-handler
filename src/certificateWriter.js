// certificateWriter.js
// Etapa 2 — Resolução de nomes de arquivo (com numeração de duplicatas) e
// gravação genérica de páginas.
//
// Duas peças reaproveitadas por `separate` (Etapa 3) e `separate-assinado`
// (Etapa 4):
//   - `resolverNomesArquivos`: transforma o array de `lerCertificados`
//     (Etapa 1) num array paralelo com `caminhoSaida` já resolvido,
//     numerando duplicatas de (nome, curso) em vez de sobrescrever ou
//     validar.
//   - `salvarPaginas`: função genérica de gravação, usando
//     `PDFDocument.copyPages` do pdf-lib — recebe uma lista de índices de
//     página (permite tanto `[indiceCertificado]` quanto
//     `[indiceCertificado, indiceProtocolo, indiceQrCode]`) e grava num
//     novo PDF.

const fs = require('fs');
const path = require('path');
const { PDFDocument } = require('pdf-lib');
const { sanitizarNomeArquivo, garantirPasta } = require('./index');

/**
 * Agrupa os certificados por par (nome, curso) sanitizado, preservando a
 * ordem de página (`cert.indice`) dentro de cada grupo — mesmo que o array
 * de entrada não venha estritamente ordenado por página.
 *
 * Certificados com `falhaExtracao: true` (ou nome/curso ausentes) não são
 * agrupados: não há como sanitizar nome/curso nulos, então a resolução de
 * caminho para essas páginas fica `null` — cabe à Etapa 5 decidir como
 * avisar e pular, sem gerar um arquivo `undefined-undefined.pdf`.
 */
function agruparPorNomeCurso(certificados) {
  const grupos = new Map();

  const ordemPorIndice = certificados
    .map((cert, pos) => ({ cert, pos }))
    .filter(({ cert }) => !cert.falhaExtracao && cert.nome && cert.curso)
    .sort((a, b) => a.cert.indice - b.cert.indice);

  for (const { cert, pos } of ordemPorIndice) {
    const nomeSan = sanitizarNomeArquivo(cert.nome);
    const cursoSan = sanitizarNomeArquivo(cert.curso);
    // Separador improvável de colidir com nomes/cursos reais, para evitar
    // que "A" + "B-C" e "A-B" + "C" caiam na mesma chave.
    const chave = `${nomeSan}\u0000${cursoSan}`;

    if (!grupos.has(chave)) {
      grupos.set(chave, []);
    }
    grupos.get(chave).push({ pos, nomeSan, cursoSan });
  }

  return grupos;
}

/**
 * Recebe o array `[{ indice, nome, curso, falhaExtracao }]` da Etapa 1
 * (`lerCertificados`) e retorna um array paralelo (mesma ordem, mesmo
 * tamanho), cada item com `caminhoSaida` adicionado:
 *   - grupo com um único certificado -> "{Nome}-{Curso}.pdf"
 *   - grupo com mais de um -> "{Nome}-{Curso}-1.pdf", "-2.pdf", ... na
 *     ordem em que as páginas aparecem no PDF de origem.
 *   - certificados com `falhaExtracao: true` -> `caminhoSaida: null`.
 *
 * `caminhoSaida` aqui é apenas o nome do arquivo (sem pasta) — a pasta de
 * destino (`--output`) é uma decisão do comando (Etapas 3/4), não desta
 * função de resolução de nomes.
 */
function resolverNomesArquivos(certificados) {
  const grupos = agruparPorNomeCurso(certificados);

  const caminhoPorPosicao = new Array(certificados.length).fill(null);

  for (const grupo of grupos.values()) {
    if (grupo.length === 1) {
      const { pos, nomeSan, cursoSan } = grupo[0];
      caminhoPorPosicao[pos] = `${nomeSan}-${cursoSan}.pdf`;
    } else {
      grupo.forEach((item, idx) => {
        caminhoPorPosicao[item.pos] = `${item.nomeSan}-${item.cursoSan}-${idx + 1}.pdf`;
      });
    }
  }

  return certificados.map((cert, pos) => ({
    ...cert,
    caminhoSaida: caminhoPorPosicao[pos],
  }));
}

/**
 * Copia um conjunto de páginas (por índice, 0-based) de `caminhoPdfOrigem`
 * para um novo PDF em `caminhoSaida`, criando a pasta de destino se
 * necessário. Genérica quanto à quantidade/ordem de páginas: usada tanto
 * por `separate` (uma página, o próprio certificado) quanto por
 * `separate-assinado` (certificado + protocolo + QR Code).
 */
async function salvarPaginas(caminhoPdfOrigem, indicesPaginas, caminhoSaida) {
  if (!fs.existsSync(caminhoPdfOrigem)) {
    throw new Error(`arquivo não encontrado: ${caminhoPdfOrigem}`);
  }
  if (!Array.isArray(indicesPaginas) || indicesPaginas.length === 0) {
    throw new Error('indicesPaginas deve ser um array não vazio');
  }

  const bytesOrigem = fs.readFileSync(caminhoPdfOrigem);
  const pdfOrigem = await PDFDocument.load(bytesOrigem, { ignoreEncryption: true });

  const pdfSaida = await PDFDocument.create();
  const paginasCopiadas = await pdfSaida.copyPages(pdfOrigem, indicesPaginas);
  paginasCopiadas.forEach((pagina) => pdfSaida.addPage(pagina));

  garantirPasta(path.dirname(caminhoSaida));

  const bytesSaida = await pdfSaida.save();
  fs.writeFileSync(caminhoSaida, bytesSaida);

  return caminhoSaida;
}

/**
 * Une PDFs em um único arquivo, preservando a ordem recebida e todas as
 * páginas de cada arquivo de origem.
 */
async function unificarPdfs(caminhosPdfs, caminhoSaida) {
  if (!Array.isArray(caminhosPdfs) || caminhosPdfs.length === 0) {
    throw new Error('caminhosPdfs deve ser um array não vazio');
  }

  const pdfSaida = await PDFDocument.create();
  for (const caminhoPdf of caminhosPdfs) {
    if (!fs.existsSync(caminhoPdf)) {
      throw new Error(`arquivo não encontrado: ${caminhoPdf}`);
    }

    const pdfOrigem = await PDFDocument.load(fs.readFileSync(caminhoPdf), {
      ignoreEncryption: true,
    });
    const indicesPaginas = pdfOrigem.getPageIndices();
    const paginasCopiadas = await pdfSaida.copyPages(pdfOrigem, indicesPaginas);
    paginasCopiadas.forEach((pagina) => pdfSaida.addPage(pagina));
  }

  garantirPasta(path.dirname(caminhoSaida));
  fs.writeFileSync(caminhoSaida, await pdfSaida.save());
  return caminhoSaida;
}

/**
 * Une PDFs já carregados em memória em um único arquivo.
 */
async function unificarBytes(pdfs, caminhoSaida) {
  if (!Array.isArray(pdfs) || pdfs.length === 0) {
    throw new Error('pdfs deve ser um array não vazio');
  }

  const pdfSaida = await PDFDocument.create();
  for (const pdfBytes of pdfs) {
    const pdfOrigem = await PDFDocument.load(pdfBytes);
    const paginasCopiadas = await pdfSaida.copyPages(pdfOrigem, pdfOrigem.getPageIndices());
    paginasCopiadas.forEach((pagina) => pdfSaida.addPage(pagina));
  }

  garantirPasta(path.dirname(caminhoSaida));
  fs.writeFileSync(caminhoSaida, await pdfSaida.save());
  return caminhoSaida;
}

module.exports = {
  resolverNomesArquivos,
  salvarPaginas,
  unificarPdfs,
  unificarBytes,
};
